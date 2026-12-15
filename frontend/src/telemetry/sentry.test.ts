import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TransactionEvent } from '@sentry/core';
import { addServerTiming, fetchClientConfig, parseClientConfig, scrubUrl, startBrowserSentry } from './sentry';
import { itemCountBucket } from './inventoryTiming';

afterEach(() => { vi.restoreAllMocks(); });

describe('client config', () => {
  it('treats an empty DSN as off: the SDK is not initialised and nothing is sent', async () => {
    const fetchMock = vi.fn((_path: RequestInfo | URL) => Promise.resolve(new Response(JSON.stringify({ sentry: { dsn: '', environment: '', tracesSampleRate: 0 } }), { status: 200 })));
    const config = await fetchClientConfig(fetchMock);
    expect(config).toBeNull();
    const transport = vi.fn();
    expect(startBrowserSentry(config, { transport })).toBe(false);
    expect(transport).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual(['/api/client-config']);
  });

  it('stays off when the config request fails', async () => {
    const failing = vi.fn((_path: RequestInfo | URL) => Promise.resolve(new Response('no', { status: 401 })));
    expect(await fetchClientConfig(failing)).toBeNull();
    expect(parseClientConfig({ sentry: { dsn: 'https://k@h/1', tracesSampleRate: 5 } })?.tracesSampleRate).toBe(1);
  });
});

describe('scrubUrl', () => {
  it('drops query strings and ids', () => {
    expect(scrubUrl('/api/products/lookup?barcode=0123456789012')).toBe('/api/products/lookup');
    expect(scrubUrl('/api/products/0123456789012')).toBe('/api/products/:id');
    expect(scrubUrl('/api/items/0190b0a4-1111-7000-8000-000000000d11/history')).toBe('/api/items/:id/history');
  });
});

describe('itemCountBucket', () => {
  it('buckets counts', () => {
    expect([0, 1, 25, 26, 100, 101, 300, 301].map(itemCountBucket)).toEqual(['0', '1-25', '1-25', '26-100', '26-100', '101-300', '101-300', '300+']);
  });
});

describe('addServerTiming', () => {
  const origin = window.location.origin;
  const entry = (over: Partial<Record<string, unknown>>): PerformanceResourceTiming => ({
    name: `${origin}/api/inventory`,
    startTime: 0,
    requestStart: 100,
    responseStart: 5100,
    serverTiming: [{ name: 'app', duration: 40, description: '' }],
    ...over,
  }) as unknown as PerformanceResourceTiming;
  const eventWith = (url: string): TransactionEvent => ({
    type: 'transaction',
    spans: [{ op: 'http.client', data: { url }, start_timestamp: performance.timeOrigin / 1000, span_id: 'a', trace_id: 'b' }],
  }) as unknown as TransactionEvent;

  it('adds the app time and the time outside the app to an /api/ http.client span', () => {
    const event = eventWith(`${origin}/api/inventory`);
    addServerTiming(event, [entry({})]);
    expect(event.spans?.[0]?.data).toMatchObject({ 'server.app_ms': 40, 'net.outside_app_ms': 4960 });
  });

  it('leaves the span alone with no matching entry or no app timing', () => {
    const noMatch = eventWith(`${origin}/api/inventory`);
    expect(() => { addServerTiming(noMatch, []); addServerTiming(noMatch, [entry({ name: `${origin}/api/other` })]); }).not.toThrow();
    const noApp = eventWith(`${origin}/api/inventory`);
    addServerTiming(noApp, [entry({ serverTiming: [] })]);
    for (const e of [noMatch, noApp]) {
      expect(e.spans?.[0]?.data).not.toHaveProperty('server.app_ms');
      expect(e.spans?.[0]?.data).not.toHaveProperty('net.outside_app_ms');
    }
  });
});
