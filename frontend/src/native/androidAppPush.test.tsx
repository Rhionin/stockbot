import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsPage } from '../components/settings/SettingsPage';
import {
  backgroundAlertsEnabled,
  disableScanAlerts,
  ensurePushSubscription,
  scanAlertsPreferred,
  setBackgroundAlerts,
  writeScanAlertPreference,
} from '../components/queue/pushAlerts';
import { askShell, onShellTokenChanged, shellInfo, shellPushAvailable, SHELL_EVENT } from './shell';

vi.mock('../telemetry/client', () => ({
  report: vi.fn(),
  reportApiResult: vi.fn(),
}));

const TOKEN = 'fcm-token-AAAAAAAAAAAAAAAA:APA91bExampleAAAAAAAAAAAAAAAA';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

type Reply = Record<string, unknown> | null;

// installApp pretends to be the Android shell: it answers each request the
// page posts the way the real shell does, and records what was asked.
function installApp(options: {
  push?: 'fcm' | 'none';
  platform?: 'android' | 'ios';
  replies?: Partial<Record<'push.enable' | 'push.disable' | 'push.status', Reply>>;
  serverFCM?: boolean;
} = {}) {
  const asked: string[] = [];
  const replies = {
    'push.enable': { type: 'push.token', token: TOKEN } as Reply,
    'push.disable': { type: 'push.token', token: TOKEN } as Reply,
    'push.status': { type: 'push.permission', value: 'granted' } as Reply,
    ...options.replies,
  };
  vi.stubGlobal('StockbotShell', { platform: options.platform ?? 'android', push: options.push ?? 'fcm', version: '0.1.0' });
  vi.stubGlobal('ReactNativeWebView', {
    postMessage: (raw: string) => {
      const message = JSON.parse(raw) as { type: 'push.enable' | 'push.disable' | 'push.status' };
      asked.push(message.type);
      const reply = replies[message.type];
      if (reply === null) return;
      queueMicrotask(() => window.dispatchEvent(new CustomEvent(SHELL_EVENT, { detail: reply })));
    },
  });
  // A browser would reach for the service worker. The app must not.
  const serviceWorker = { register: vi.fn(), getRegistration: vi.fn(() => Promise.resolve(undefined)) };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: serviceWorker });
  const posted: unknown[] = [];
  const deleted: unknown[] = [];
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/api/settings/supply')) return Promise.resolve(jsonResponse({ months: 3, opening: false, wipePhrase: 'WIPE INVENTORY' }));
    if (url.endsWith('/api/settings/group-rule')) return Promise.resolve(jsonResponse({ rule: 'same_as_ran_out' }));
    if (url.endsWith('/api/push/vapid-public-key')) return Promise.resolve(jsonResponse({ publicKey: '', fcm: options.serverFCM ?? true }));
    if (url.endsWith('/api/push/subscriptions') && method === 'POST') {
      posted.push(JSON.parse(String(init?.body)));
      return Promise.resolve(jsonResponse({ endpoint: TOKEN }));
    }
    if (url.endsWith('/api/push/subscriptions') && method === 'DELETE') {
      deleted.push(JSON.parse(String(init?.body)));
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  });
  return { asked, posted, deleted, serviceWorker };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
  setBackgroundAlerts(false);
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('the Android app bridge', () => {
  it('is absent in a browser', () => {
    expect(shellInfo()).toBeNull();
    expect(shellPushAvailable()).toBe(false);
  });

  it('is not trusted without the WebView channel', () => {
    vi.stubGlobal('StockbotShell', { platform: 'android', push: 'fcm' });
    expect(shellInfo()).toBeNull();
  });

  it('reports what this build can do', () => {
    installApp({ push: 'none' });
    expect(shellInfo()).toEqual({ platform: 'android', push: 'none' });
    expect(shellPushAvailable()).toBe(false);
  });

  it('recognises the iOS app, which has no push', () => {
    installApp({ platform: 'ios', push: 'none' });
    expect(shellInfo()).toEqual({ platform: 'ios', push: 'none' });
    expect(shellPushAvailable()).toBe(false);
  });

  it('rejects an unknown platform', () => {
    installApp({ platform: 'windows' as 'ios', push: 'none' });
    expect(shellInfo()).toBeNull();
  });

  it('gives up when the app does not answer', async () => {
    installApp({ replies: { 'push.enable': null } });
    await expect(askShell('push.enable', 20)).resolves.toBeNull();
  });

  it('tells the page when Firebase replaces the device token', () => {
    const seen: string[] = [];
    const stop = onShellTokenChanged((token) => seen.push(token));
    window.dispatchEvent(new CustomEvent(SHELL_EVENT, { detail: { type: 'push.token-changed', token: 'new-token' } }));
    window.dispatchEvent(new CustomEvent(SHELL_EVENT, { detail: { type: 'push.token', token: 'not-a-change' } }));
    stop();
    window.dispatchEvent(new CustomEvent(SHELL_EVENT, { detail: { type: 'push.token-changed', token: 'after-stop' } }));
    expect(seen).toEqual(['new-token']);
  });
});

// A hand-driven app: it records what the page asks and replies only when the test says.
function installQuietApp() {
  const asked: string[] = [];
  vi.stubGlobal('StockbotShell', { platform: 'android', push: 'fcm', version: '0.1.0' });
  vi.stubGlobal('ReactNativeWebView', {
    postMessage: (raw: string) => { asked.push((JSON.parse(raw) as { type: string }).type); },
  });
  const reply = (detail: Record<string, unknown>) => act(async () => {
    window.dispatchEvent(new CustomEvent(SHELL_EVENT, { detail }));
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  });
  return { asked, reply };
}

function watch<T>(promise: Promise<T>) {
  const state: { settled: boolean; value?: T } = { settled: false };
  void promise.then((value) => { state.settled = true; state.value = value; });
  return state;
}

const granted = { type: 'push.permission', value: 'granted' };
const token = (value: string) => ({ type: 'push.token', token: value });

describe('overlapping requests to the Android app', () => {
  it('gives push.enable its token even when a permission reply arrives first', async () => {
    const app = installQuietApp();
    const enable = watch(askShell('push.enable'));
    const status = watch(askShell('push.status'));
    await waitFor(() => expect(app.asked).toEqual(['push.enable']));

    await app.reply(granted);
    expect(enable.settled).toBe(false);
    expect(status.settled).toBe(false);

    await app.reply(token('device-1'));
    expect(enable.value).toEqual(token('device-1'));
    await waitFor(() => expect(app.asked).toEqual(['push.enable', 'push.status']));
    expect(status.settled).toBe(false);

    await app.reply(granted);
    expect(status.value).toEqual(granted);
  });

  it('gives push.status its permission even when a token reply arrives first', async () => {
    const app = installQuietApp();
    const status = watch(askShell('push.status'));
    const enable = watch(askShell('push.enable'));
    await waitFor(() => expect(app.asked).toEqual(['push.status']));

    await app.reply(token('device-1'));
    expect(status.settled).toBe(false);
    expect(enable.settled).toBe(false);

    await app.reply(granted);
    expect(status.value).toEqual(granted);
    await waitFor(() => expect(app.asked).toEqual(['push.status', 'push.enable']));

    await app.reply(token('device-1'));
    expect(enable.value).toEqual(token('device-1'));
  });

  it('never answers a request with a token change, which still reaches its listener', async () => {
    const app = installQuietApp();
    const changes: string[] = [];
    const stop = onShellTokenChanged((value) => changes.push(value));
    const enable = watch(askShell('push.enable'));
    const disable = watch(askShell('push.disable'));
    await waitFor(() => expect(app.asked).toEqual(['push.enable']));

    await app.reply({ type: 'push.token-changed', token: 'rotated-1' });
    expect(enable.settled).toBe(false);
    expect(disable.settled).toBe(false);

    await app.reply(token('device-1'));
    expect(enable.value).toEqual(token('device-1'));
    await waitFor(() => expect(app.asked).toEqual(['push.enable', 'push.disable']));

    await app.reply({ type: 'push.token-changed', token: 'rotated-2' });
    expect(disable.settled).toBe(false);

    await app.reply(token('device-2'));
    expect(disable.value).toEqual(token('device-2'));
    stop();
    expect(changes).toEqual(['rotated-1', 'rotated-2']);
  });
});

describe('scan alerts in the Android app', () => {
  it('stores the device token, never the service worker', async () => {
    const app = installApp();
    writeScanAlertPreference(true);

    const result = await ensurePushSubscription();

    expect(result).toEqual({ ok: true });
    expect(app.posted).toHaveLength(1);
    expect(app.posted[0]).toMatchObject({ kind: 'fcm', token: TOKEN });
    expect(app.posted[0]).not.toHaveProperty('userId');
    expect(app.posted[0]).not.toHaveProperty('endpoint');
    expect(app.serviceWorker.register).not.toHaveBeenCalled();
    expect(backgroundAlertsEnabled()).toBe(true);
  });

  it('stores nothing and turns the switch off when Android denies permission', async () => {
    const app = installApp({ replies: { 'push.enable': { type: 'push.error', reason: 'denied' } } });
    writeScanAlertPreference(true);

    const result = await ensurePushSubscription();

    expect(result).toEqual({ ok: false, reason: 'denied' });
    expect(app.posted).toHaveLength(0);
    expect(scanAlertsPreferred()).toBe(false);
    expect(backgroundAlertsEnabled()).toBe(false);
  });

  it('does not ask Android when this pantry cannot send to the app', async () => {
    const app = installApp({ serverFCM: false });
    writeScanAlertPreference(true);

    const result = await ensurePushSubscription();

    expect(result).toEqual({ ok: false, reason: 'empty-vapid' });
    expect(app.asked).toEqual([]);
    expect(app.posted).toHaveLength(0);
  });

  it('reports a failed token fetch instead of storing anything', async () => {
    const app = installApp({ replies: { 'push.enable': { type: 'push.error', reason: 'failed' } } });
    writeScanAlertPreference(true);
    expect(await ensurePushSubscription()).toEqual({ ok: false, reason: 'subscribe-rejected' });
    expect(app.posted).toHaveLength(0);
  });

  it('removes the token from the server when alerts are turned off', async () => {
    const app = installApp();
    writeScanAlertPreference(true);

    const problem = await disableScanAlerts();

    expect(problem).toBeNull();
    expect(app.asked).toEqual(['push.disable']);
    expect(app.deleted).toEqual([{ token: TOKEN }]);
    expect(scanAlertsPreferred()).toBe(false);
  });

  it('is on by default and asks Android on first launch, with no choice saved', async () => {
    const app = installApp();

    expect(scanAlertsPreferred()).toBe(true);
    const result = await ensurePushSubscription();

    expect(result).toEqual({ ok: true });
    expect(app.asked).toEqual(['push.enable']);
    expect(app.posted).toHaveLength(1);
    expect(backgroundAlertsEnabled()).toBe(true);
  });

  it('stays off after Android denies the first-launch prompt', async () => {
    const app = installApp({ replies: { 'push.enable': { type: 'push.error', reason: 'denied' } } });

    expect(await ensurePushSubscription()).toEqual({ ok: false, reason: 'denied' });
    expect(scanAlertsPreferred()).toBe(false);
    expect(await ensurePushSubscription()).toEqual({ ok: false, reason: 'not-granted' });
    expect(app.asked).toEqual(['push.enable']);
    expect(app.posted).toHaveLength(0);
  });

  it('stays off once the person turned the switch off', async () => {
    const app = installApp();
    await disableScanAlerts();
    app.asked.length = 0;

    expect(scanAlertsPreferred()).toBe(false);
    expect(await ensurePushSubscription()).toEqual({ ok: false, reason: 'not-granted' });
    expect(app.asked).toEqual([]);
    expect(app.posted).toHaveLength(0);
  });

  it('is still off by default in a browser, which needs a click for permission', () => {
    installApp({ push: 'none' });
    expect(scanAlertsPreferred()).toBe(false);
  });

  it('uses the browser path outside the app', async () => {
    const app = installApp();
    vi.unstubAllGlobals();
    vi.stubGlobal('Notification', { permission: 'granted' });
    writeScanAlertPreference(true);
    const result = await ensurePushSubscription();
    // No PushManager here, which only the browser path checks for.
    expect(result).toEqual({ ok: false, reason: 'no-push' });
    expect(app.asked).toEqual([]);
  });
});

describe('the Settings switch in the iOS app', () => {
  it('shows alerts as unavailable and never uses browser web push', async () => {
    const app = installApp({ platform: 'ios', push: 'none' });
    const pushManager = vi.fn();
    vi.stubGlobal('PushManager', function PushManager() { pushManager(); });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent("This build of the app can't receive alerts."));
    expect(screen.getByRole('switch', { name: 'Scan alerts on this device' })).toBeDisabled();
    expect(app.serviceWorker.register).not.toHaveBeenCalled();
    expect(app.asked).toEqual([]);
    expect(app.posted).toHaveLength(0);
    expect(pushManager).not.toHaveBeenCalled();
  });
});

describe('the Settings switch in the Android app', () => {
  it('turns on through the app and says the switch is for this phone', async () => {
    const app = installApp({ replies: { 'push.status': { type: 'push.permission', value: 'default' } } });
    writeScanAlertPreference(false);

    render(<SettingsPage />);
    const toggle = await screen.findByRole('switch', { name: 'Scan alerts on this device' });
    expect(toggle).toHaveAccessibleDescription(/This phone only/);
    expect(toggle).not.toBeChecked();

    fireEvent.click(toggle);

    await waitFor(() => expect(app.posted).toHaveLength(1));
    expect(app.posted[0]).toMatchObject({ kind: 'fcm', token: TOKEN });
    await waitFor(() => expect(toggle).toBeChecked());
    expect(screen.getByRole('status')).toHaveTextContent('On: alerts arrive even when Stockbot is closed');
  });

  it('explains how to unblock notifications when Android says no', async () => {
    const app = installApp({ replies: { 'push.enable': { type: 'push.error', reason: 'denied' } } });
    writeScanAlertPreference(false);

    render(<SettingsPage />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Scan alerts on this device' }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Settings > Apps > Stockbot > Notifications'));
    expect(app.posted).toHaveLength(0);
    expect(screen.getByRole('switch', { name: 'Scan alerts on this device' })).not.toBeChecked();
  });

  it('says so when this build cannot receive alerts', async () => {
    installApp({ push: 'none' });
    render(<SettingsPage />);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent("This build of the app can't receive alerts."));
    expect(screen.getByRole('switch', { name: 'Scan alerts on this device' })).toBeDisabled();
  });
});
