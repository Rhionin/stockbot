import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchClientConfig, parseClientConfig, scrubUrl, startBrowserSentry } from './sentry';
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
