import { useState } from 'react';
import { Badge, Button, Group, Stack, Text } from '@stockbot/ui/primitives';
import {
  authorizeProvider,
  resetProviderLedger,
} from '../../api/client';
import type { ProviderListEntry } from '@stockbot/shared/providerList';
import { providerListEntries } from '@stockbot/shared/providerList';
import type { ProviderInfo } from '@stockbot/shared/types';
import { inlineFailure } from '@stockbot/shared/contract';
import { krogerAppAskAdminConnect, storeNameContext, type StoreNameContext } from '@stockbot/shared/krogerAppCopy';
import { askAdminReconnect } from '@stockbot/shared/listCopy';

export interface ProviderPanelProps {
  providers: ProviderListEntry[];
  onChanged: () => void;
  canConnect?: boolean;
  connectNoticeCtx?: StoreNameContext;
  /** The Needs attention section already shows the connection problem and its fix, so the panel keeps only its badge. */
  connectionShownInSection?: boolean;
}

const stateLabel: Record<ProviderInfo['connectionState'], string> = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  reauth_required: 'Reconnect required',
  not_required: 'No connection needed',
};

export const ProviderPanel = ({
  providers,
  onChanged,
  canConnect = true,
  connectNoticeCtx,
  connectionShownInSection = false,
}: ProviderPanelProps) => {
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const rows = providerListEntries(providers);
  const noticeCtx = connectNoticeCtx ?? storeNameContext(null);

  if (rows.length === 0) {
    return null;
  }

  const connect = async (provider: ProviderInfo) => {
    setPending(provider.id);
    setError('');
    try {
      const { authorizationUrl } = await authorizeProvider(provider.id);
      window.location.assign(authorizationUrl);
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to start the connection.') ?? '');
      setPending('');
    }
  };

  const resetLedger = async (provider: ProviderInfo) => {
    setPending(`${provider.id}-ledger`);
    setError('');
    try {
      await resetProviderLedger(provider.id);
      onChanged();
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to forget what was already sent.') ?? '');
    } finally {
      setPending('');
    }
  };

  return (
    <Stack webHook="page-cluster" gap="xs" aria-label="Grocery providers">
      {rows.map((provider) => (
        <ProviderRow
          key={provider.id}
          provider={provider}
          pending={pending}
          canConnect={canConnect}
          connectNoticeCtx={noticeCtx}
          connectionShownInSection={connectionShownInSection}
          onConnect={() => void connect(provider)}
          onResetLedger={() => void resetLedger(provider)}
        />
      ))}
      {error !== '' && <Text role="alert" c="red" size="sm">{error}</Text>}
    </Stack>
  );
};

const ProviderRow = ({
  provider,
  pending,
  canConnect,
  connectNoticeCtx,
  connectionShownInSection,
  onConnect,
  onResetLedger,
}: {
  provider: ProviderInfo;
  pending: string;
  canConnect: boolean;
  connectionShownInSection: boolean;
  connectNoticeCtx: StoreNameContext;
  onConnect: () => void;
  onResetLedger: () => void;
}) => {
  const busy = pending === provider.id || pending === `${provider.id}-ledger`;
  const showConnect = provider.credentialsConfigured && provider.connectionState === 'disconnected';
  const showReconnect = provider.credentialsConfigured && provider.connectionState === 'reauth_required';
  const adminConnectNotice = !connectionShownInSection && !canConnect && (showConnect || showReconnect)
    ? (showReconnect ? askAdminReconnect(connectNoticeCtx) : krogerAppAskAdminConnect(connectNoticeCtx))
    : '';

  return (
    <Stack gap="xs">
      <Group justify="flex-start" align="flex-start" wrap="wrap">
        <Group gap="xs">
          <Text fw={600}>{provider.displayName}</Text>
          {!provider.credentialsConfigured && <Badge color="gray">unconfigured</Badge>}
          {provider.credentialsConfigured && provider.connectionState !== 'not_required' && (
            <Badge variant="light">{stateLabel[provider.connectionState]}</Badge>
          )}
        </Group>
        <Group gap="xs">
          {!connectionShownInSection && canConnect && showConnect && (
            <Button size="xs" loading={busy} onPress={onConnect}>
              Connect
            </Button>
          )}
          {!connectionShownInSection && canConnect && showReconnect && (
            <Button size="xs" loading={busy} onPress={onConnect}>
              Reconnect
            </Button>
          )}
          {adminConnectNotice !== '' && (
            <Text size="sm">{adminConnectNotice}</Text>
          )}
          {provider.credentialsConfigured && (provider.connectionState === 'connected' || provider.connectionState === 'not_required') && (
            <Stack gap={2} align="flex-end">
              <Button
                size="xs"
                variant="light"
                webHook="provider-start-new-cart"
                loading={pending === `${provider.id}-ledger`}
                onPress={onResetLedger}
              >
                Start a new cart
              </Button>
              <Text size="xs" c="dimmed" webHook="cart-reset-note">This forgets what was already sent and clears checked-off lines.</Text>
            </Stack>
          )}
        </Group>
        {provider.connectionState === 'reauth_required' && (
          <Text size="sm" c="dimmed">The connection expired. Reconnect to keep provisioning.</Text>
        )}
      </Group>
    </Stack>
  );
};