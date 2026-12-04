import { useRef, useState } from 'react';
import { Button, Loader, Stack, Text, Title } from '@stockbot/ui/primitives';
import { authorizeProvider, exportShoppingList, resolveUnknownProvision, currentAuthSession } from '../../api/client';
import type { ProviderInfo, ProvisionReport, ShoppingListEntry } from '@stockbot/shared/types';
import { inlineFailure } from '@stockbot/shared/contract';
import {
  exportWholeRequestErrorFromApi,
  provisionBlockedSendHint,
  provisionEmptyListNote,
  provisionSendButtonLabel,
  provisionSendHint,
  provisionStoreLabel,
  type ProvisionWholeRequestError,
} from '@stockbot/shared/provisionExportUX';
import type { StoreNameContext } from '@stockbot/shared/krogerAppCopy';
import { provisionQuantity } from './outcome';
import { ProvisionResultPanel } from './ProvisionResultPanel';

const headingWeight = { fontWeight: '600' } as const;

export interface ProvisionButtonProps {
  provider: ProviderInfo | null;
  entries: ShoppingListEntry[];
  explainEmpty?: boolean;
  onFinished: () => void;
  /** Overrides session role in tests; defaults from the active household membership. */
  householdAdmin?: boolean;
  canConnect?: boolean;
  connectNoticeCtx?: StoreNameContext;
}

const storeIsReady = (provider: ProviderInfo | null) => (
  provider !== null
  && provider.credentialsConfigured
  && (provider.connectionState === 'connected' || provider.connectionState === 'not_required')
);

const canProvision = (provider: ProviderInfo | null, entries: ShoppingListEntry[], inFlight: boolean) => {
  if (inFlight) return false;
  if (!entries.some((entry) => provisionQuantity(entry) >= 1)) return false;
  if (provider === null || !provider.credentialsConfigured) return true;
  return storeIsReady(provider);
};

function exportEnvelopeError(error: unknown): ProvisionWholeRequestError | undefined {
  return exportWholeRequestErrorFromApi(error);
}

const activeHouseholdAdmin = (): boolean => {
  const session = currentAuthSession();
  const householdId = session?.activeHouseholdId;
  if (householdId === null || householdId === undefined || householdId === '') return false;
  return session?.memberships.find((m) => m.householdId === householdId)?.role === 'owner';
};

export const ProvisionButton = ({
  provider,
  entries,
  explainEmpty = false,
  onFinished,
  householdAdmin,
  canConnect,
  connectNoticeCtx,
}: ProvisionButtonProps) => {
  const [inFlight, setInFlight] = useState(false);
  const [report, setReport] = useState<ProvisionReport | null>(null);
  const [envelopeError, setEnvelopeError] = useState<ProvisionWholeRequestError | undefined>();
  const [requestError, setRequestError] = useState('');
  const [cartUrl, setCartUrl] = useState<string | undefined>();
  const flushRef = useRef<((options?: { blockedSend?: boolean }) => true | Promise<boolean>) | null>(null);
  const [blockedSendHint, setBlockedSendHint] = useState('');

  const staged = entries.some((entry) => provisionQuantity(entry) >= 1);
  const enabled = canProvision(provider, entries, inFlight);
  const storeLabel = provisionStoreLabel(provider?.displayName);
  const sendLabel = provisionSendButtonLabel(storeLabel);
  const admin = householdAdmin ?? activeHouseholdAdmin();

  const provision = async () => {
    setInFlight(true);
    // Commit pending cart checks before the export, so the server ledger sees them first.
    const flush = flushRef.current;
    const flushed = flush?.({ blockedSend: true }) ?? (!showResultPanel);
    if (flushed !== true && !(await flushed)) {
      setInFlight(false);
      return;
    }
    setBlockedSendHint('');
    setRequestError('');
    setReport(null);
    setEnvelopeError(undefined);
    setCartUrl(undefined);
    try {
      const providerId = provider !== null && provider.credentialsConfigured ? provider.id : undefined;
      const result = await exportShoppingList(providerId);
      setReport(result);
      const handoff = (result as ProvisionReport & { handoff?: { url?: string } }).handoff;
      if (handoff?.url) {
        setCartUrl(handoff.url);
      }
      onFinished();
    } catch (requestError) {
      setReport(null);
      const envelope = exportEnvelopeError(requestError);
      if (envelope === 'store_disabled') {
        setEnvelopeError(undefined);
        onFinished();
        return;
      }
      if (envelope !== undefined) {
        setEnvelopeError(envelope);
      } else {
        setRequestError(inlineFailure(requestError, 'These items could not be sent to your store.') ?? '');
      }
    } finally {
      setInFlight(false);
    }
  };

  const resolve = async (entryId: string, reachedProvider: boolean) => {
    if (provider === null || entryId === '') return;
    setRequestError('');
    await resolveUnknownProvision(entryId, provider.id, reachedProvider);
    onFinished();
    // Errors propagate to the panel, which shows them in the row.
  };

  const reconnect = async () => {
    if (provider === null) return;
    setRequestError('');
    try {
      const { authorizationUrl } = await authorizeProvider(provider.id);
      window.location.assign(authorizationUrl);
    } catch (requestError) {
      setRequestError(inlineFailure(requestError, 'Unable to start the connection.') ?? '');
    }
  };

  const showEmpty = explainEmpty && !staged;
  const showUnconfigured = provider !== null && !provider.credentialsConfigured;
  const showResultPanel = (report !== null || envelopeError !== undefined) && requestError === '';
  const showHttpError = requestError !== '';
  const hasNotices = showEmpty || showUnconfigured || showResultPanel || showHttpError;

  return (
    <div className="provision-control">
      <Button
        webHook="shopping-send"
        leftSection={inFlight ? <Loader size="xs" ink="currentColor" /> : undefined}
        aria-busy={inFlight || undefined}
        aria-label={inFlight ? 'Sending…' : sendLabel}
        disabled={!enabled || inFlight}
        onPress={() => void provision()}
      >
        {inFlight ? 'Sending…' : sendLabel}
      </Button>
      <Text webHook="shopping-send-hint" size="sm" c="dimmed">
        {provisionSendHint(storeLabel)}
      </Text>
      {blockedSendHint !== '' && (
        <Text webHook="provision-blocked-send-hint" size="sm" c="red" role="alert">
          {blockedSendHint}
        </Text>
      )}
      {hasNotices && (
        <Stack webHook="provision-notices" gap="sm">
          {showEmpty && (
            <Text size="sm">{provisionEmptyListNote(storeLabel)}</Text>
          )}
          {showUnconfigured && provider !== null && (
            <Text size="sm" c="dimmed">{provider.displayName} is unconfigured.</Text>
          )}
          {showHttpError && (
            <Stack gap="xs" role="status" aria-live="polite" aria-label="Cart send result">
              <Title order={3} size="sm" style={headingWeight}>
                Cart send result
              </Title>
              <Text size="sm" c="red">{requestError}</Text>
              <Button webHook="provision-result-action" variant="light" onPress={() => void provision()}>
                Try again
              </Button>
            </Stack>
          )}
          {showResultPanel && (
            <ProvisionResultPanel
              report={report}
              envelopeError={envelopeError}
              householdAdmin={admin}
              provider={provider}
              cartUrl={cartUrl}
              canConnect={canConnect}
              connectNoticeCtx={connectNoticeCtx}
              onDismiss={() => {
                setReport(null);
                setEnvelopeError(undefined);
              }}
              onTryAgain={() => void provision()}
              onReconnect={() => void reconnect()}
              onResolveUnknown={(entryId, reached) => resolve(entryId, reached)}
              flushRef={flushRef}
              onBlockedSave={(failedIds) => setBlockedSendHint(provisionBlockedSendHint(failedIds.length))}
              onBlockedSaveCleared={() => setBlockedSendHint('')}
              onBlockedSaveRemaining={(failedCount) => {
                setBlockedSendHint((hint) => (hint === '' ? '' : provisionBlockedSendHint(failedCount)));
              }}
            />
          )}
        </Stack>
      )}
    </div>
  );
};
