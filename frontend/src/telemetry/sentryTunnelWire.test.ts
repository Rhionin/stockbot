import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as Sentry from '@sentry/react';
import { afterEach, describe, expect, it } from 'vitest';
import { resetBrowserSentryForTest, SENTRY_TUNNEL_PATH, startBrowserSentry } from './sentry';

// The Go tunnel test posts this fixture. The SDK's real fetch transport must
// still produce the same envelope shape, or an SDK upgrade can slip past the
// server's strict header parsing unnoticed.
const fixture = readFileSync(resolve(__dirname, '../../../shared/fixtures/sentry-browser-transaction.envelope'), 'utf8');

function keysOf(line: string | undefined): string[] {
  return Object.keys(JSON.parse(line ?? '{}') as Record<string, unknown>).sort();
}

describe('Sentry tunnel wire format', () => {
  afterEach(async () => { await resetBrowserSentryForTest(); });

  it('posts a transaction to the tunnel with a content type the server accepts and the fixture envelope shape', async () => {
    const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fakeFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init });
      return Promise.resolve(new Response('', { status: 200 }));
    }) as typeof fetch;

    startBrowserSentry(
      { dsn: 'https://public@o1.ingest.example/123', environment: 'test', tracesSampleRate: 1 },
      { transport: (options) => Sentry.makeFetchTransport(options, fakeFetch) },
    );
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- the static lifecycle sends a transaction only for a forced root
    Sentry.startSpan({ name: 'inventory.ready', op: 'ui.load', forceTransaction: true }, () => undefined);
    await Sentry.flush(2000);

    const sent = requests.filter((request) => request.url === SENTRY_TUNNEL_PATH);
    expect(sent.length).toBeGreaterThan(0);
    const request = sent[0]!;
    const headers = new Headers(request.init?.headers);
    const contentType = headers.get('content-type');
    expect([null, 'application/x-sentry-envelope']).toContain(contentType);
    expect(request.init?.method).toBe('POST');

    const sentLines = String(request.init?.body).split('\n');
    const fixtureLines = fixture.split('\n');
    expect(keysOf(sentLines[0])).toEqual(keysOf(fixtureLines[0]));
    expect(keysOf(sentLines[1])).toEqual(keysOf(fixtureLines[1]));
    expect(JSON.parse(sentLines[1]!)).toMatchObject({ type: 'transaction' });
  });
});
