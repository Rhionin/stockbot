import { StrictMode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHELL_EVENT } from '../../native/shell';
import { ScanAlertHost } from './ScanAlertHost';
import { disableScanAlerts, ensurePushSubscription, setBackgroundAlerts, writeScanAlertPreference } from './pushAlerts';

vi.mock('../../telemetry/client', () => ({ report: vi.fn(), reportApiResult: vi.fn() }));

const FakeNotification = { permission: 'granted' as NotificationPermission };

class FakeEventSource {
  addEventListener() {}
  close() {}
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

interface Counts { vapid: number; posts: Array<Record<string, unknown>>; deletes: number }

function installNetwork(): Counts {
  const counts: Counts = { vapid: 0, posts: [], deletes: 0 };
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/push/vapid-public-key')) {
      counts.vapid += 1;
      return Promise.resolve(json({ publicKey: 'BElk', fcm: true }));
    }
    if (url.endsWith('/api/push/subscriptions') && init?.method === 'POST') {
      counts.posts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return Promise.resolve(json({}));
    }
    if (url.includes('/api/push/') && init?.method === 'DELETE') {
      counts.deletes += 1;
      return Promise.resolve(json({}));
    }
    throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url}`);
  });
  return counts;
}

const mountHost = () => render(
  <StrictMode><MemoryRouter><ScanAlertHost /></MemoryRouter></StrictMode>,
);

// Fake network answers on microtasks, so draining them settles the host without a timer.
const settle = () => act(async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); });

describe('push registration once per load (web)', () => {
  let endpoint = 'https://push.example/one';
  let current: { endpoint: string } | null = null;

  beforeEach(() => {
    endpoint = 'https://push.example/one';
    current = null;
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('Notification', FakeNotification);
    vi.stubGlobal('PushManager', function PushManager() {});
    const registration = {
      pushManager: {
        getSubscription: () => Promise.resolve(current === null ? null : subscription(current.endpoint)),
        subscribe: () => {
          current = { endpoint };
          return Promise.resolve(subscription(endpoint));
        },
      },
    };
    const subscription = (e: string) => ({
      endpoint: e,
      unsubscribe: () => {
        current = null;
        return Promise.resolve(true);
      },
      toJSON: () => ({ endpoint: e, keys: { p256dh: 'p256', auth: 'auth' } }),
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: () => Promise.resolve(registration),
        ready: Promise.resolve(registration),
        getRegistration: () => Promise.resolve(registration),
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
    writeScanAlertPreference(true);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
    setBackgroundAlerts(false);
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('a load with a remount reads the key and posts once, and the next load with the same endpoint does neither', async () => {
    const counts = installNetwork();
    const first = mountHost();
    first.unmount();
    mountHost();
    await settle();
    expect(counts.vapid).toBe(1);
    expect(counts.posts).toHaveLength(1);

    cleanup();
    mountHost();
    await settle();
    expect(counts.vapid).toBe(1);
    expect(counts.posts).toHaveLength(1);
  });

  it('posts once when the endpoint changed', async () => {
    const counts = installNetwork();
    mountHost();
    await settle();
    expect(counts.posts).toHaveLength(1);

    cleanup();
    endpoint = 'https://push.example/two';
    current = { endpoint };
    mountHost();
    await settle();
    expect(counts.posts).toHaveLength(2);
    expect(counts.posts[1]).toMatchObject({ endpoint: 'https://push.example/two' });
  });

  it('posts again after alerts are turned off and on', async () => {
    const counts = installNetwork();
    mountHost();
    await settle();
    expect(counts.posts).toHaveLength(1);

    await act(async () => {
      await disableScanAlerts();
    });
    writeScanAlertPreference(true);
    await act(async () => {
      await ensurePushSubscription();
    });
    expect(counts.posts).toHaveLength(2);
  });
});

describe('push registration once per load (Android shell)', () => {
  let token = 'token-a';
  let enables = 0;

  beforeEach(() => {
    token = 'token-a';
    enables = 0;
    vi.stubGlobal('EventSource', FakeEventSource);
    const shell = window as unknown as Record<string, unknown>;
    shell['StockbotShell'] = { platform: 'android', push: 'fcm' };
    shell['ReactNativeWebView'] = {
      postMessage: (message: string) => {
        const { type } = JSON.parse(message) as { type: string };
        if (type === 'push.enable') enables += 1;
        const reply = { type: 'push.token', token };
        queueMicrotask(() => window.dispatchEvent(new CustomEvent(SHELL_EVENT, { detail: reply })));
      },
    };
    writeScanAlertPreference(true);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
    setBackgroundAlerts(false);
    const shell = window as unknown as Record<string, unknown>;
    delete shell['StockbotShell'];
    delete shell['ReactNativeWebView'];
  });

  const tokenChanged = (value: string) => act(async () => {
    window.dispatchEvent(new CustomEvent(SHELL_EVENT, { detail: { type: 'push.token-changed', token: value } }));
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  });

  it('a load with a remount and a duplicate token-changed event posts once, and a second load posts none', async () => {
    const counts = installNetwork();
    const first = mountHost();
    first.unmount();
    mountHost();
    await tokenChanged('token-a');
    await tokenChanged('token-a');
    await settle();
    expect(counts.vapid).toBe(1);
    expect(counts.posts).toHaveLength(1);
    expect(counts.posts[0]).toMatchObject({ kind: 'fcm', token: 'token-a' });

    cleanup();
    mountHost();
    await settle();
    expect(enables).toBeGreaterThan(0);
    expect(counts.vapid).toBe(1);
    expect(counts.posts).toHaveLength(1);
  });

  it('posts once when the device token changed', async () => {
    const counts = installNetwork();
    mountHost();
    await settle();
    expect(counts.posts).toHaveLength(1);

    token = 'token-b';
    await tokenChanged('token-b');
    await settle();
    expect(counts.posts).toHaveLength(2);
    expect(counts.posts[1]).toMatchObject({ token: 'token-b' });
  });

  it('posts again after alerts are turned off and on', async () => {
    const counts = installNetwork();
    mountHost();
    await settle();
    expect(counts.posts).toHaveLength(1);

    await act(async () => {
      await disableScanAlerts();
    });
    writeScanAlertPreference(true);
    await act(async () => {
      await ensurePushSubscription();
    });
    expect(counts.posts).toHaveLength(2);
  });
});
