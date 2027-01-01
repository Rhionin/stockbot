import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '@stockbot/shared/types';
import { shoppingListEntry } from '../../testFixtures/wire';
import { ShoppingListPage } from './ShoppingListPage';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const inventory: InventoryItem[] = [{
  item: {
    id: 'oats',
    userId: 'user-1',
    productId: 'p-oats',
    product: { id: 'p-oats', name: 'Rolled Oats', category: 'Pantry', unitOfMeasure: 'bags' },
    targetQuantity: null,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 1,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
}];

type Gate = { resolve: () => void; fail: () => void };

const failure = () => new Response(JSON.stringify({ error: 'The list server had a problem.', code: 'internal' }), {
  status: 500, headers: { 'Content-Type': 'application/json' },
});

// Each page load starts with GET /api/providers; holding that call holds the whole load.
const setup = () => {
  const gates: Gate[] = [];
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url === '/api/providers') {
      return new Promise<Response>((resolve) => {
        gates.push({
          resolve: () => resolve(json([])),
          fail: () => resolve(failure()),
        });
      });
    }
    if (url.startsWith('/api/shopping-list') && method === 'GET') {
      return Promise.resolve(json([shoppingListEntry({ id: 'line-1', itemId: 'oats', quantity: 2, source: 'manual', purchasedAt: null })]));
    }
    if (url === '/api/inventory') return Promise.resolve(json(inventory));
    if (url === '/api/stores') return Promise.resolve(json({ canConnect: false, stores: [] }));
    if (url === '/api/groups') return Promise.resolve(json([]));
    return Promise.resolve(new Response('{}', { status: 404 }));
  }));
  render(<MemoryRouter><ShoppingListPage /></MemoryRouter>);
  const gate = async (n: number) => {
    await waitFor(() => expect(gates.length).toBeGreaterThan(n));
    return gates[n]!;
  };
  return { gate };
};

// One macrotask: every promise chain started by the failed response has run by then.
const settled = () => new Promise<void>((resolve) => { setImmediate(resolve); });

const startAnotherLoad = () => window.dispatchEvent(new Event('stockbot:item-changed'));

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: /prefers-reduced-motion/.test(query), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }) as unknown as MediaQueryList);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Shopping list overlapping loads', () => {
  it('keeps the newer list when an older load fails after it', async () => {
    const { gate } = setup();
    const older = await gate(0);
    startAnotherLoad();
    const newer = await gate(1);

    newer.resolve();
    expect(await screen.findByRole('group', { name: 'Rolled Oats' })).toBeInTheDocument();
    await act(async () => {
      older.fail();
      await settled();
    });

    expect(screen.queryByText('The list server had a problem.')).toBeNull();
    expect(screen.getByRole('group', { name: 'Rolled Oats' })).toBeInTheDocument();
  });

  it('shows the error when the newest load fails, even if an older one succeeds after it', async () => {
    const { gate } = setup();
    const older = await gate(0);
    startAnotherLoad();
    const newer = await gate(1);

    newer.fail();
    older.resolve();

    expect(await screen.findByText('The list server had a problem.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Rolled Oats' })).toBeNull();
  });
});
