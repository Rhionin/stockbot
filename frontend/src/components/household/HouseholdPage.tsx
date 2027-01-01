import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { copyTextIfSupported } from '../../utils/clipboard';
import { Alert, Button, Group, Radio, RadioGroup, Stack, Text, TextInput, Title } from '@stockbot/ui/primitives';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  HOUSEHOLD_DELETE_SENTENCE,
  hostedErrorSentence,
  type Household,
  type HouseholdSettings,
  type InviteSummary,
  type Member,
} from '@stockbot/shared/contract';
import {
  ApiError,
  changeMemberRole,
  createInvite,
  createResetLink,
  deleteAccount,
  deleteHousehold,
  getExportJob,
  getHousehold,
  getHouseholdSettings,
  currentAuthSession,
  getSession,
  listInvites,
  listMembers,
  listStores,
  removeMember,
  renameHousehold,
  restoreHousehold,
  revokeInvite,
  startExport,
} from '../../api/client';
import { useHouseholdSession } from '../auth/householdSession';
import { formatOperatorHouseholdRestockLabel } from './operatorHouseholdCopy';
import { ScannersSection } from './ScannersSection';
import { StoresSection } from '../stores/StoresSection';
import { StoreAppSection } from './storeApp/StoreAppSection';
import { krogerCallbackIsError, krogerCallbackMessage, linkedCartStoreName, storeNameCtx } from './storeApp/krogerAppMessages';
import './storeApp/storeApp.css';

function hosted(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.code !== '') return hostedErrorSentence(error.code);
  return error instanceof Error ? error.message : fallback;
}

function inviteLabel(invite: InviteSummary): string {
  if (invite.status === 'revoked') return 'Cancelled';
  if (invite.status === 'used') return 'Used';
  if (invite.status === 'expired') return 'Expired';
  return `Expires ${new Date(invite.expiresAt).toLocaleString()}`;
}

function copyLink(url: string) {
  copyTextIfSupported(url);
}

const INVITE_PANEL_KEY = 'stockbot.createdInvite';
const COPY_FAILED_SENTENCE = "Couldn't copy. Select the link and copy it.";

type CreatedInvite = { id: string; url: string; scope: string };

function loadCreatedInvite(scope: string): CreatedInvite | null {
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(INVITE_PANEL_KEY) ?? 'null');
    if (parsed !== null && typeof parsed === 'object') {
      const { id, url, scope: savedScope } = parsed as Record<string, unknown>;
      if (typeof id === 'string' && typeof url === 'string' && url !== '' && savedScope === scope) {
        return { id, url, scope };
      }
    }
  } catch {
    // unreadable storage means no saved panel
  }
  return null;
}

function saveCreatedInvite(invite: CreatedInvite | null) {
  try {
    if (invite === null) window.sessionStorage.removeItem(INVITE_PANEL_KEY);
    else window.sessionStorage.setItem(INVITE_PANEL_KEY, JSON.stringify(invite));
  } catch {
    // the panel still shows for this visit
  }
}

type MemberBusy = { id: string; action: 'role' | 'remove' | 'reset' } | null;

function memberActionError(error: unknown): string {
  if (error instanceof ApiError && error.code === 'last_owner') {
    return hostedErrorSentence('last_owner');
  }
  return error instanceof Error ? error.message : 'Something went wrong.';
}

export function HouseholdPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { auth, logout, replaceAuth } = useHouseholdSession();
  const active = auth?.households.find((row) => row.id === auth.activeHouseholdId) ?? null;
  const isOwner = active?.role === 'owner';
  const owner = isOwner;
  const householdId = auth?.activeHouseholdId ?? '';
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<InviteSummary[]>([]);
  const [settings, setSettings] = useState<HouseholdSettings | null>(null);
  const [household, setHousehold] = useState<Household | null>(null);
  const [loadError, setLoadError] = useState('');
  const [membersError, setMembersError] = useState('');
  const [memberResetUrls, setMemberResetUrls] = useState<Record<string, string>>({});
  const [memberBusy, setMemberBusy] = useState<MemberBusy>(null);
  const [memberConfirm, setMemberConfirm] = useState<{ id: string; action: 'role' | 'remove' } | null>(null);
  const [inviteRole, setInviteRole] = useState<'member' | 'owner'>('member');
  const inviteScope = `${auth?.user?.id ?? ''}:${householdId}`;
  const [savedInvite, setCreatedInvite] = useState<CreatedInvite | null>(() => loadCreatedInvite(inviteScope));
  const createdInvite = savedInvite?.scope === inviteScope ? savedInvite : null;
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [renewingInviteId, setRenewingInviteId] = useState('');
  const [inviteError, setInviteError] = useState('');
  const [inviteLoading, setInviteLoading] = useState(false);
  const [revokingInviteId, setRevokingInviteId] = useState('');
  const [exportLinks, setExportLinks] = useState<{ jsonUrl: string | null; csvUrl: string | null } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportNotice, setExportNotice] = useState('');
  const [deleteName, setDeleteName] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [accountError, setAccountError] = useState('');
  // The unsaved Household name text. Refreshes keep it; a save or a switch to another household drops it.
  const [nameDraft, setNameDraft] = useState<{ householdId: string; text: string } | null>(null);
  const [renameLoading, setRenameLoading] = useState(false);
  const [renameError, setRenameError] = useState('');
  const [renameNotice, setRenameNotice] = useState('');
  const [krogerNotice, setKrogerNotice] = useState('');
  const [krogerNoticeIsError, setKrogerNoticeIsError] = useState(false);
  const [linkedStoreName, setLinkedStoreName] = useState<string | null>(null);
  const [storeCanConnect, setStoreCanConnect] = useState(true);
  const [setupStepOnOpen, setSetupStepOnOpen] = useState<number | undefined>();

  useEffect(() => {
    const outcome = searchParams.get('kroger');
    if (outcome === null) return;
    const message = krogerCallbackMessage(outcome, storeNameCtx(linkedStoreName), isOwner);
    if (message !== '') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot OAuth return handling
      setKrogerNotice(message);
      setKrogerNoticeIsError(krogerCallbackIsError(outcome));
    }
    if (krogerCallbackIsError(outcome) && isOwner) {
      setSetupStepOnOpen(7);
    }
    const params = new URLSearchParams(searchParams);
    params.delete('kroger');
    void navigate({ pathname: '/household', search: params.toString() }, { replace: true });
  }, [searchParams, navigate, isOwner, linkedStoreName]);

  const draftText = nameDraft?.householdId === householdId ? nameDraft.text : null;
  const displayedHouseholdName = draftText ?? household?.name ?? active?.name ?? '';

  const load = useCallback(async () => {
    if (householdId === '') return;
    try {
      const [people, pending, nextSettings, detail, stores] = await Promise.all([
        listMembers(householdId),
        listInvites(),
        getHouseholdSettings(),
        getHousehold(householdId),
        listStores().catch(() => ({ stores: [], defaultStoreId: null, lookupsEnabled: false, canConnect: false })),
      ]);
      setMembers(people);
      setInvites(pending);
      setSettings(nextSettings);
      setHousehold(detail);
      setLinkedStoreName(linkedCartStoreName(stores.stores));
      setStoreCanConnect(stores.canConnect);
      setLoadError('');
    } catch (requestError) {
      setLoadError(hosted(requestError, 'Stockbot could not load this household.'));
    }
  }, [householdId]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const showCreatedInvite = (invite: CreatedInvite) => {
    setCreatedInvite(invite);
    setCopyStatus('idle');
    saveCreatedInvite(invite);
  };

  const copyCreatedInvite = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }
  };

  const renew = async (invite: InviteSummary) => {
    setInviteError('');
    setRenewingInviteId(invite.id);
    try {
      const created = await createInvite(invite.role === 'owner' ? { role: 'owner' } : {});
      showCreatedInvite({ id: created.id, url: created.url, scope: inviteScope });
      await revokeInvite(invite.id);
      await load();
    } catch (requestError) {
      setInviteError(hosted(requestError, hostedErrorSentence('forbidden_role')));
    } finally {
      setRenewingInviteId('');
    }
  };

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setInviteError('');
    setInviteLoading(true);
    try {
      const created = await createInvite(owner && inviteRole === 'owner' ? { role: 'owner' } : {});
      showCreatedInvite({ id: created.id, url: created.url, scope: inviteScope });
      await load();
    } catch (requestError) {
      setInviteError(hosted(requestError, hostedErrorSentence('forbidden_role')));
    } finally {
      setInviteLoading(false);
    }
  };

  const exportHousehold = async () => {
    setExporting(true);
    setExportError('');
    setExportNotice('');
    try {
      const created = await startExport();
      let job = await getExportJob(created.jobId);
      for (let attempt = 0; job.status === 'pending' && attempt < 10; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 200));
        job = await getExportJob(created.jobId);
      }
      if (job.status === 'failed') {
        setExportError('The export failed. Try again.');
      } else {
        setExportLinks({ jsonUrl: job.jsonUrl, csvUrl: job.csvUrl });
        setExportNotice(job.status === 'ready' ? 'Export ready.' : 'Export in progress.');
      }
    } catch (requestError) {
      setExportError(hosted(requestError, hostedErrorSentence('forbidden_role')));
    } finally {
      setExporting(false);
    }
  };

  const removeHousehold = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (household === null) return;
    setExportError('');
    setExportNotice('');
    try {
      const deleted = await deleteHousehold(household.id, deleteName);
      setHousehold(deleted);
      setExportNotice(deleted.message);
    } catch (requestError) {
      setExportError(hosted(requestError, hostedErrorSentence('confirmation_mismatch')));
    }
  };

  const removeAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAccountError('');
    try {
      await deleteAccount(accountEmail);
      logout();
    } catch (requestError) {
      setAccountError(hosted(requestError, hostedErrorSentence('last_owner')));
    }
  };

  const runMemberAction = async (userId: string, action: 'role' | 'remove', fn: () => Promise<void>) => {
    setMembersError('');
    setMemberBusy({ id: userId, action });
    try {
      await fn();
      await load();
    } catch (requestError) {
      setMembersError(memberActionError(requestError));
    } finally {
      setMemberBusy(null);
    }
  };

  const resetMemberLink = async (member: Member) => {
    setMembersError('');
    setMemberBusy({ id: member.userId, action: 'reset' });
    try {
      const link = await createResetLink(householdId, member.userId);
      setMemberResetUrls((current) => ({ ...current, [member.userId]: link.url }));
    } catch (requestError) {
      setMembersError(memberActionError(requestError));
    } finally {
      setMemberBusy(null);
    }
  };

  const ownerCount = members.filter((member) => member.role === 'owner').length;
  const memberRowBusy = (userId: string) => memberBusy?.id === userId;
  const memberActionLoading = (userId: string, action: 'role' | 'remove' | 'reset') =>
    memberBusy?.id === userId && memberBusy.action === action;

  const saveHouseholdName = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isOwner || householdId === '') return;
    setRenameError('');
    setRenameNotice('');
    setRenameLoading(true);
    try {
      const trimmed = displayedHouseholdName.trim();
      const updated = await renameHousehold(householdId, trimmed);
      setHousehold(updated);
      await getSession();
      const session = currentAuthSession();
      if (session) replaceAuth(session);
      setNameDraft(null);
      setRenameNotice('Household name saved.');
    } catch (requestError) {
      setRenameError(hosted(requestError, hostedErrorSentence('invalid_input')));
    } finally {
      setRenameLoading(false);
    }
  };

  const revoke = async (inviteId: string) => {
    setInviteError('');
    setRevokingInviteId(inviteId);
    try {
      await revokeInvite(inviteId);
      if (createdInvite?.id === inviteId) {
        setCreatedInvite(null);
        saveCreatedInvite(null);
      }
      await load();
    } catch (requestError) {
      setInviteError(hosted(requestError, hostedErrorSentence('forbidden_role')));
    } finally {
      setRevokingInviteId('');
    }
  };

  return (
    <Stack webHook="household-page" gap="lg">
      <Title order={2}>{household?.name ?? active?.name ?? 'Household'}</Title>
      <section aria-labelledby="household-name-heading">
        <Title id="household-name-heading" order={3}>Household name</Title>
        {isOwner ? (
          <form aria-label="Rename household" onSubmit={(event) => { void saveHouseholdName(event); }}>
            <Group align="flex-end" wrap="wrap" mt="sm">
              <TextInput
                label="Household name"
                aria-label="Household name"
                value={displayedHouseholdName}
                onChangeText={(text) => setNameDraft({ householdId, text })}
                disabled={renameLoading}
                style={{ flex: 1, minWidth: '12rem' }}
              />
              <Button submit loading={renameLoading}>Save name</Button>
              {renameNotice !== '' && <Text role="status">{renameNotice}</Text>}
              {renameError !== '' && <Text role="alert" c="red">{renameError}</Text>}
            </Group>
          </form>
        ) : (
          <Text mt="sm">{household?.name ?? active?.name ?? 'Household'}</Text>
        )}
      </section>
      {settings && <Text>{formatOperatorHouseholdRestockLabel(settings.restockMode)}</Text>}

      <section aria-labelledby="members-heading">
        <Title id="members-heading" order={3}>Members</Title>
        {loadError !== '' && <Alert color="red" variant="light" role="alert">{loadError}</Alert>}
        {membersError !== '' && <Alert color="red" variant="light" role="alert">{membersError}</Alert>}
        <ul className="household-list">
          {members.map((member) => (
            <li key={member.userId}>
              <span>{member.email}</span>
              <span>{member.role === 'owner' ? 'Owner' : 'Member'}</span>
              {memberResetUrls[member.userId] && (
                <Group gap="xs" wrap="wrap">
                  <Text role="status">Reset link for {member.email}: {memberResetUrls[member.userId]}</Text>
                  <Button size="compact-sm" variant="default" onPress={() => copyLink(memberResetUrls[member.userId] ?? '')}>
                    Copy link
                  </Button>
                </Group>
              )}
              {owner && member.role === 'owner' && ownerCount < 2 && (
                <Text size="sm" c="dimmed">Stockbot needs at least one owner. Make someone else an owner first.</Text>
              )}
              {owner && !(member.role === 'owner' && ownerCount < 2) && (
                <Group gap="xs">
                  <Button
                    size="compact-sm"
                    variant="default"
                    disabled={memberRowBusy(member.userId)}
                    loading={memberActionLoading(member.userId, 'role')}
                    onPress={() => setMemberConfirm({ id: member.userId, action: 'role' })}
                  >
                    {member.role === 'owner' ? 'Make member' : 'Make owner'}
                  </Button>
                  <Button
                    size="compact-sm"
                    variant="default"
                    disabled={memberRowBusy(member.userId)}
                    loading={memberActionLoading(member.userId, 'remove')}
                    aria-label={`Remove ${member.email}`}
                    onPress={() => setMemberConfirm({ id: member.userId, action: 'remove' })}
                  >
                    Remove
                  </Button>
                </Group>
              )}
              {owner && (
                <Group gap="xs">
                  <Button
                    size="compact-sm"
                    variant="subtle"
                    disabled={memberRowBusy(member.userId)}
                    loading={memberActionLoading(member.userId, 'reset')}
                    onPress={() => { void resetMemberLink(member); }}
                  >
                    Reset link
                  </Button>
                </Group>
              )}
              {owner && memberConfirm?.id === member.userId && (
                <Group gap="xs" role="group" aria-label={`Confirm change for ${member.email}`}>
                  <Text>
                    {memberConfirm.action === 'remove'
                      ? `Remove ${member.email} from this household?`
                      : member.role === 'owner'
                        ? `Make ${member.email} a member? They will no longer be a household admin.`
                        : `Make ${member.email} a household admin?`}
                  </Text>
                  <Button
                    size="compact-sm"
                    variant="default"
                    aria-label={memberConfirm.action === 'remove' ? `Confirm remove ${member.email}` : `Confirm role change for ${member.email}`}
                    onPress={() => {
                      const action = memberConfirm.action;
                      setMemberConfirm(null);
                      void runMemberAction(member.userId, action, () =>
                        (action === 'remove'
                          ? removeMember(householdId, member.userId)
                          : changeMemberRole(householdId, member.userId, member.role === 'owner' ? 'member' : 'owner')
                        ).then(() => undefined),
                      );
                    }}
                  >
                    {memberConfirm.action === 'remove' ? 'Remove' : 'Confirm'}
                  </Button>
                  <Button size="compact-sm" variant="subtle" onPress={() => setMemberConfirm(null)}>Cancel</Button>
                </Group>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="invites-heading">
        <Title id="invites-heading" order={3}>Invites</Title>
        {inviteError !== '' && <Alert color="red" variant="light" role="alert">{inviteError}</Alert>}
        <form aria-label="Create invite" onSubmit={(event) => { void create(event); }}>
          <Group align="flex-end">
            {owner && (
              <RadioGroup label="Role" value={inviteRole} onChange={(value) => setInviteRole(value as 'member' | 'owner')}>
                <Group mt="xs">
                  <Radio value="member" label="Member" />
                  <Radio value="owner" label="Owner" />
                </Group>
              </RadioGroup>
            )}
            <Button submit loading={inviteLoading}>Create invite</Button>
          </Group>
        </form>
        {createdInvite !== null && (
          <Stack gap="xs" mt="sm">
            <Group gap="xs" wrap="wrap">
              <Text role="status">Invite link: {createdInvite.url}</Text>
              <Button size="compact-sm" variant="default" onPress={() => { void copyCreatedInvite(createdInvite.url); }}>
                Copy link
              </Button>
              {typeof navigator.share === 'function' && (
                <Button
                  size="compact-sm"
                  variant="default"
                  onPress={() => { void navigator.share({ url: createdInvite.url }).catch(() => undefined); }}
                >
                  Share
                </Button>
              )}
              {copyStatus === 'copied' && <Text role="status">Copied</Text>}
              {copyStatus === 'failed' && <Text role="alert">{COPY_FAILED_SENTENCE}</Text>}
            </Group>
            <Text>Copy this link now. It will not be shown again.</Text>
          </Stack>
        )}
        <ul className="household-list">
          {invites.filter((invite) => invite.status === 'open' || invite.status === 'revoked').map((invite) => (
            <li key={invite.id}>
              <span>{invite.email ?? 'Anyone with the link'}</span>
              <span>{invite.role === 'owner' ? 'Owner' : 'Member'}</span>
              <span>{inviteLabel(invite)}</span>
              {invite.status === 'open' && createdInvite?.id !== invite.id && (
                <Button
                  size="compact-sm"
                  variant="default"
                  loading={renewingInviteId === invite.id}
                  onPress={() => { void renew(invite); }}
                >
                  Create a new link
                </Button>
              )}
              {invite.status === 'open' && (
                <Button
                  size="compact-sm"
                  variant="default"
                  loading={revokingInviteId === invite.id}
                  onPress={() => { void revoke(invite.id); }}
                >
                  Revoke invite
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {krogerNotice !== '' && (
        <Alert
          color={krogerNoticeIsError ? 'red' : 'teal'}
          variant="light"
          role={krogerNoticeIsError ? 'alert' : 'status'}
        >
          {krogerNotice}
        </Alert>
      )}

      <StoreAppSection
        householdId={householdId}
        householdName={household?.name ?? active?.name ?? 'Household'}
        isAdmin={isOwner}
        linkedStoreName={linkedStoreName}
        canConnect={storeCanConnect}
        setupStepOnOpen={setupStepOnOpen}
        onSetupOpened={() => setSetupStepOnOpen(undefined)}
      />

      <StoresSection />

      <ScannersSection householdName={household?.name ?? active?.name ?? 'Household'} isOwner={isOwner} />

      {owner && (
        <section aria-labelledby="export-heading">
          <Title id="export-heading" order={3}>Export and delete</Title>
          <Text>{HOUSEHOLD_DELETE_SENTENCE}</Text>
          {exportError !== '' && <Alert color="red" variant="light" role="alert">{exportError}</Alert>}
          {exportNotice !== '' && <Alert color="teal" variant="light" role="status">{exportNotice}</Alert>}
          <Group>
            <Button loading={exporting} onPress={() => { void exportHousehold(); }}>Export household</Button>
          </Group>
          {exportLinks !== null && (exportLinks.jsonUrl || exportLinks.csvUrl) && (
            <Group gap="md">
              {exportLinks.jsonUrl && <a href={exportLinks.jsonUrl}>Download JSON</a>}
              {exportLinks.csvUrl && <a href={exportLinks.csvUrl}>Download CSV</a>}
            </Group>
          )}
          {household?.deletedAt ? (
            <Button onPress={() => {
              void restoreHousehold(household.id)
                .then((restored) => {
                  setHousehold(restored);
                  setExportNotice('Household restored.');
                })
                .catch((requestError: unknown) => {
                  setExportError(hosted(requestError, 'Could not restore this household.'));
                });
            }}>
              Restore household
            </Button>
          ) : (
            <form aria-label="Delete household" onSubmit={(event) => { void removeHousehold(event); }}>
              <TextInput
                label={`Type ${household?.name ?? 'the household name'} to delete`}
                value={deleteName}
                onChangeText={setDeleteName}
              />
              <Button submit color="red" mt="sm">Delete household</Button>
            </form>
          )}
        </section>
      )}

      <section aria-labelledby="account-heading">
        <Title id="account-heading" order={3}>Your account</Title>
        {accountError !== '' && <Alert color="red" variant="light" role="alert">{accountError}</Alert>}
        <form aria-label="Delete account" onSubmit={(event) => { void removeAccount(event); }}>
          <TextInput
            label={`Type ${auth?.user?.email ?? 'your email'} to delete the account`}
            value={accountEmail}
            onChangeText={setAccountEmail}
          />
          <Button submit color="red" mt="sm">Delete account</Button>
        </form>
      </section>

      <section aria-labelledby="other-households-heading">
        <Title id="other-households-heading" order={3}>Other households</Title>
        <Text>Switch between households or start a new one.</Text>
        <Button variant="default" mt="sm" onPress={() => navigate('/households')}>
          Switch or add a household
        </Button>
      </section>
    </Stack>
  );
}
