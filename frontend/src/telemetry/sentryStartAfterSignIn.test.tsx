import { render } from '@testing-library/react';
import * as Sentry from '@sentry/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserSentryStarter, initBrowserSentry, resetBrowserSentryForTest } from './sentry';

const configBody = { sentry: { dsn: 'https://public@o1.ingest.example/123', environment: 'test', tracesSampleRate: 1 } };

describe('Sentry start after sign-in', () => {
  afterEach(async () => { await resetBrowserSentryForTest(); });

  it('stays off while signed out, then starts when the signed-in app mounts', async () => {
    let signedIn = false;
    const fetchMock = vi.fn(() => Promise.resolve(
      signedIn
        ? new Response(JSON.stringify(configBody), { status: 200, headers: { 'Content-Type': 'application/json' } })
        : new Response('{}', { status: 401 }),
    ));
    vi.stubGlobal('fetch', fetchMock);

    expect(await initBrowserSentry(fetchMock as unknown as typeof fetch)).toBe(false);
    expect(Sentry.getClient()).toBeUndefined();

    signedIn = true;
    render(<BrowserSentryStarter />);
    await vi.waitFor(() => { expect(Sentry.getClient()).toBeDefined(); });
  });
});
