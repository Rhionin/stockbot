import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shoppingListEntry } from '../../testFixtures/wire';
import { ShoppingListPage } from './ShoppingListPage';
import '../../App.css';

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const inventory = [{
  item: {
    id: 'oats',
    product: { id: 'p-oats', name: 'Restock Oats', category: 'Dry goods', unitOfMeasure: 'bags' },
    targetQuantity: 3,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 1,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
}];

const restockBody = {
  household: { kind: 'months', value: 2 },
  householdLabel: '2 months',
  appliesTo: 1,
  itemCount: 1,
  items: [{
    itemId: 'oats', productId: 'p-oats', name: 'Restock Oats', unit: 'bags', target: { kind: 'amount', value: 3 },
    level: 'low', sourceLabel: '', valueLabel: '3', rowSource: '', chain: [],
    categories: [], setLabel: '3 bags',
  }],
  categories: [],
  notRestocked: 0,
  suggestionCount: 0,
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: /prefers-reduced-motion/.test(query),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Shopping list row menu during a refresh', () => {
  it('stays open when the refreshed list gives the planned row a new saved id', async () => {
    let listId = 'auto-row-1';
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list/fill' && method === 'POST') {
        listId = 'auto-row-2';
        return Promise.resolve(jsonResponse({}));
      }
      if (url.startsWith('/api/shopping-list') && method === 'GET') {
        return Promise.resolve(jsonResponse([shoppingListEntry({ id: listId, itemId: 'oats', quantity: 2, source: 'auto', purchasedAt: null })]));
      }
      if (url === '/api/inventory') return Promise.resolve(jsonResponse(inventory));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(restockBody));
      if (url === '/api/groups') return Promise.resolve(jsonResponse([]));
      if (url === '/api/stores') return Promise.resolve(jsonResponse({ canConnect: false, stores: [] }));
      throw new Error(`Unexpected request: ${method} ${url}`);
    }));
    render(<MemoryRouter><ShoppingListPage /></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Restock Oats' }));
    expect(await screen.findByRole('menuitem', { name: "Don't restock Restock Oats" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Update the list' }));
    await waitFor(() => expect(listId).toBe('auto-row-2'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update the list' })).toBeEnabled());

    expect(screen.getByRole('menuitem', { name: "Don't restock Restock Oats" })).toBeInTheDocument();
  });
});
