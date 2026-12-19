import { render, screen } from '@testing-library/react';
import * as Sentry from '@sentry/react';
import type { Envelope } from '@sentry/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '@stockbot/shared/types';
import { lastKnownStamp, writeLastKnown } from '../api/lastKnown';
import { InventoryPage } from '../components/inventory/InventoryPage';
import { resetBrowserSentryForTest, SentryRoutes, startBrowserSentry } from './sentry';

const PRODUCT_NAME = 'Zanzibar Oat Milk';
const BARCODE = '0123456789012';

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const row = (id: string, name: string): InventoryItem => ({
  item: {
    id, userId: 'user-1', productId: `product-${id}`,
    product: { id: `product-${id}`, name, category: 'Dairy', unitOfMeasure: 'unit', barcodes: [BARCODE] },
    targetQuantity: null, createdAt: '2026-01-01T00:00:00Z', replenishmentMode: 'target',
  },
  instanceCount: 1, nearExpiryCount: 0, expiredCount: 0, needsAttention: false,
} as InventoryItem);

class FakeEventSource {
  addEventListener() { /* no live events in this test */ }
  close() { /* nothing to close */ }
}

const TracedRoutes = SentryRoutes(Routes);

interface Captured { envelopes: Envelope[]; requests: Array<{ url: string; headers: Headers }> }

function install(): Captured {
  const captured: Captured = { envelopes: [], requests: [] };
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    captured.requests.push({ url, headers: new Headers(init?.headers) });
    if (url === '/api/inventory') return Promise.resolve(jsonResponse([row('milk', PRODUCT_NAME)]));
    if (url === '/api/restock' || url === '/api/settings/supply') return Promise.resolve(jsonResponse(null));
    return Promise.resolve(jsonResponse([]));
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('EventSource', FakeEventSource);
  startBrowserSentry(
    { dsn: 'https://public@o1.ingest.example/123', environment: 'test', tracesSampleRate: 1 },
    { transport: () => ({
      send: (envelope: Envelope) => { captured.envelopes.push(envelope); return Promise.resolve({}); },
      flush: () => Promise.resolve(true),
    }) },
  );
  return captured;
}

function transactions(captured: Captured): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const envelope of captured.envelopes) {
    for (const item of envelope[1]) {
      const payload = item[1] as Record<string, unknown>;
      if (payload['type'] === 'transaction') out.push(payload);
    }
  }
  return out;
}

describe('Inventory tracing from the saved copy', () => {
  let captured: Captured;
  beforeEach(() => { captured = install(); });
  afterEach(async () => { await resetBrowserSentryForTest(); });

  it('marks a load served from the saved copy as cached and records when fresh data arrived', async () => {
    writeLastKnown('inventory', {
      items: [row('oats', 'Saved Oats')], settings: null, groups: [], suggestions: [], products: [], restock: null,
    }, lastKnownStamp());
    render(<MemoryRouter initialEntries={['/inventory']}><TracedRoutes><Route path="/inventory" element={<InventoryPage />} /></TracedRoutes></MemoryRouter>);
    await screen.findByText(PRODUCT_NAME);
    await vi.waitFor(async () => {
      await Sentry.flush(100);
      const names = transactions(captured).flatMap((tx) => (tx['spans'] as Array<Record<string, unknown>>)).map((span) => span['description']);
      expect(names).toContain('inventory.fresh');
      expect(names).toContain('inventory.ready');
    }, { timeout: 8000, interval: 300 });

    const spans = transactions(captured).flatMap((tx) => (tx['spans'] as Array<Record<string, unknown>>));
    const data = (name: string) => spans.find((span) => span['description'] === name)!['data'] as Record<string, unknown>;
    expect(data('inventory.ready')['inventory.source']).toBe('cached');
    expect(data('inventory.fresh')['inventory.source']).toBe('cached');
  });
});
