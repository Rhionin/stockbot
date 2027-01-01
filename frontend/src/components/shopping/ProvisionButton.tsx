import { useRef, useState, type ReactNode } from 'react';
import { Button, Loader, Stack, Text, Title } from '@stockbot/ui/primitives';
import { authorizeProvider, exportShoppingList, resolveUnknownProvision, currentAuthSession } from '../../api/client';
import type { CartState, ProviderInfo, ProvisionReport, ShoppingListEntry } from '@stockbot/shared/types';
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
import { itemsPhrase } from './shoppingCopy';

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
  /** The linked store's name, used in place of the provider's name. */
  storeName?: string | null;
  /** Whether the next send starts a new cart; omit to show the plain hint. */
  cart?: CartState;
  /** Shown in Send's place while the provider needs connecting. */
  connectPanel?: ReactNode;
  /** Places the send bar and the notices separately; omit to render them together. */
  children?: (parts: { bar: ReactNode; notices: ReactNode }) => ReactNode;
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
  storeName,
  cart,
  connectPanel,
  children,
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
  const storeLabel = provisionStoreLabel(storeName ?? provider?.displayName);
  const sendLabel = provisionSendButtonLabel(storeLabel);
  const admin = householdAdmin ?? activeHouseholdAdmin();

  const provision = async (fresh = false) => {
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
      const result = await exportShoppingList(providerId, fresh ? { fresh: true } : undefined);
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

  const toSend = entries.reduce((sum, entry) => sum + (provisionQuantity(entry) >= 1 ? 1 : 0), 0);
  const needsConnect = connectPanel !== undefined && provider !== null && provider.credentialsConfigured && !storeIsReady(provider);
  const cartLine = cart === undefined
    ? provisionSendHint(storeLabel)
    : cart.state === 'new'
      ? `Starts a new ${storeLabel} cart`
      : 'Adds to your open cart';
  const sentReport = report !== null && showResultPanel ? report : null;
  const sentCount = sentReport === null ? 0 : sentReport.exported;

  const bar = (
    <div className="provision-control shopping-send-bar" data-ui="shopping-send-bar">
      {needsConnect ? connectPanel : (
        <>
          <div className="shopping-send-summary">
            {(cart !== undefined || (storeName ?? '') !== '') && (
              <Text webHook="shopping-send-count" size="sm" fw={600}>
                {toSend === 1 ? '1 line to send' : `${toSend} lines to send`}
              </Text>
            )}
            <Text webHook="shopping-send-hint" size="sm" c="dimmed">{cartLine}</Text>
          </div>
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
        </>
      )}
    </div>
  );

  const notices = (
    <>
      {blockedSendHint !== '' && (
        <Text webHook="provision-blocked-send-hint" size="sm" c="red" role="alert">
          {blockedSendHint}
        </Text>
      )}
      {hasNotices && (
        <Stack webHook="provision-notices" gap="sm">
          {sentReport !== null && cart !== undefined && sentReport.exported > 0 && (
            <div className="shopping-send-confirmation" role="status">
              <Text fw={600}>
                {sentReport.startedNewCart === true
                  ? `Started a new ${storeLabel} cart with ${itemsPhrase(sentCount)}`
                  : `Added ${itemsPhrase(sentCount)} to your open cart`}
              </Text>
              {sentReport.startedNewCart !== true && (
                <Button size="xs" variant="subtle" onPress={() => void provision(true)}>
                  Already checked out? Send the whole list
                </Button>
              )}
            </div>
          )}
          {showEmpty && (
            <Text size="sm">{provisionEmptyListNote(storeLabel)}</Text>
          )}
          {showUnconfigured && provider !== null && (
            <Text size="sm" c="dimmed">{provider.displayName} isn't set up on this server yet.</Text>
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
              storeName={storeName}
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
    </>
  );

  if (children !== undefined) return <>{children({ bar, notices })}</>;
  return (
    <div className="provision-control-wrap">
      {bar}
      {notices}
    </div>
  );
};
