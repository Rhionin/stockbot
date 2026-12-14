import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OFFLINE_SENTENCE, notifyApiSuccess } from '@stockbot/shared/contract';
import type { ProviderInfo } from '@stockbot/shared/types';
import { ServerNoticeBanner } from '../shell/ServerNoticeBanner';
import { krogerAppAskAdminConnect } from '@stockbot/shared/krogerAppCopy';
import { askAdminReconnect } from '@stockbot/shared/listCopy';
import { ProviderPanel } from './ProviderPanel';

const provider = (overrides: Partial<ProviderInfo>): ProviderInfo => ({
  id: 'kroger',
  displayName: 'Kroger',
  capabilities: {
    auth: 'oauth2_authorization_code',
    delivery: 'server_push',
    confirmation: 'per_request',
    mutation: 'add_only',
    identity: 'derived',
  },
  connectionState: 'disconnected',
  credentialsConfigured: true,
  ...overrides,
});

type PanelProps = {
  canConnect?: boolean;
  connectNoticeCtx?: { store: string; storePossessive: string };
  connectionShownInSection?: boolean;
};

const renderPanel = (
  providers: ProviderInfo[],
  onChanged: () => void = () => undefined,
  extra: PanelProps = {},
) => render(
  <ProviderPanel providers={providers} onChanged={onChanged} {...extra} />,
);

const expectCredentialsStayOffTheRow = () => {
  expect(screen.queryByRole('button', { name: /setup/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: /credentials/i })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Client ID')).not.toBeInTheDocument();
};

describe('ProviderPanel', () => {
  afterEach(() => {
    notifyApiSuccess();
    vi.unstubAllGlobals();
  });
  it('offers Connect when the provider is configured and disconnected', () => {
    renderPanel([provider({ connectionState: 'disconnected' })]);
    expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
  });

  it('hides Connect and shows ask-admin connect copy when canConnect is false', () => {
    const ctx = { store: 'Kroger', storePossessive: "Kroger's" };
    renderPanel([provider({ connectionState: 'disconnected' })], () => undefined, {
      canConnect: false,
      connectNoticeCtx: ctx,
    });
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
    expect(screen.getByText(krogerAppAskAdminConnect(ctx))).toBeInTheDocument();
  });

  it('hides Reconnect and shows ask-admin connect copy when canConnect is false', () => {
    const ctx = { store: 'Kroger', storePossessive: "Kroger's" };
    renderPanel([provider({ connectionState: 'reauth_required' })], () => undefined, {
      canConnect: false,
      connectNoticeCtx: ctx,
    });
    expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
    expect(screen.getByText(askAdminReconnect(ctx))).toBeInTheDocument();
    expect(screen.queryByText(krogerAppAskAdminConnect(ctx))).not.toBeInTheDocument();
  });

  it('stays quiet about asking an admin when the Needs attention section says it', () => {
    const ctx = { store: 'Kroger', storePossessive: "Kroger's" };
    renderPanel([provider({ connectionState: 'disconnected' })], () => undefined, {
      canConnect: false,
      connectNoticeCtx: ctx,
      connectionShownInSection: true,
    });
    expect(screen.queryByText(krogerAppAskAdminConnect(ctx))).not.toBeInTheDocument();
  });

  it('keeps the state badge but hides Connect and Reconnect while the Needs attention section shows the problem', () => {
    const { rerender } = renderPanel([provider({ connectionState: 'disconnected' })], () => undefined, { connectionShownInSection: true });
    expect(screen.getByText('Disconnected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
    rerender(<ProviderPanel providers={[provider({ connectionState: 'reauth_required' })]} onChanged={() => undefined} connectionShownInSection />);
    expect(screen.getByText('Reconnect required')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
  });

  it('explains an expired connection and offers Reconnect', () => {
    renderPanel([provider({ connectionState: 'reauth_required' })]);
    expect(screen.getByText(/connection expired/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeInTheDocument();
  });

  it('offers a new-cart control when connected and leaves disconnect off the row', () => {
    renderPanel([provider({ connectionState: 'connected' })]);
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start a new cart' })).toBeInTheDocument();
    expect(screen.getByText('This forgets what was already sent and clears checked-off lines.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save credentials' })).not.toBeInTheDocument();
    expectCredentialsStayOffTheRow();
  });

  it('marks an unconfigured provider and hides the connection control', () => {
    renderPanel([provider({ credentialsConfigured: false, connectionState: 'disconnected' })]);
    expect(screen.getByText('unconfigured')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
    expectCredentialsStayOffTheRow();
  });

  it('shows no connection control when a connection is not required', () => {
    renderPanel([provider({ connectionState: 'not_required' })]);
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start a new cart' })).toBeInTheDocument();
    expect(screen.getByText('This forgets what was already sent and clears checked-off lines.')).toBeInTheDocument();
  });

  it('starts the authorization redirect', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      authorizationUrl: 'https://api.kroger.com/oauth?state=abc',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))));
    renderPanel([provider({ connectionState: 'disconnected' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await screen.findByRole('button', { name: 'Connect' });
    expect(assign).toHaveBeenCalledWith('https://api.kroger.com/oauth?state=abc');
  });

  it('shows a provider outage inline and leaves the banner down', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      error: "Kroger isn't responding. Try again later.",
      code: 'provider_unavailable',
      provider: 'Kroger',
    }), { status: 502, headers: { 'Content-Type': 'application/json' } }))));
    render(
      <>
        <ServerNoticeBanner />
        <ProviderPanel providers={[provider({ connectionState: 'disconnected' })]} onChanged={() => undefined} />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText("Kroger isn't responding. Try again later.")).toBeVisible();
    expect(screen.queryByTestId('server-notice-banner')).not.toBeInTheDocument();
    expect(screen.queryByText(OFFLINE_SENTENCE)).not.toBeInTheDocument();
    expect(screen.queryByText('Unable to start the connection.')).not.toBeInTheDocument();
  });
});
