import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastHost } from '@stockbot/ui/primitives';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem, ShoppingListEntry } from '@stockbot/shared/types';
import { shoppingListEntry } from '../../testFixtures/wire';
import { ShoppingListPage } from './ShoppingListPage';
import '../../App.css';

const inventoryItem = (id: string, name: string): InventoryItem => ({
  item: {
    id,
    userId: 'user-1',
    productId: `product-${id}`,
    product: { id: `product-${id}`, name, category: 'Pantry', unitOfMeasure: 'boxes' },
    targetQuantity: null,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 1,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
});

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const store = (id: string, name: string, position: number) => ({
  id, name, kind: 'in_person', position, linkedProvider: null, locationId: null, locationChain: null, cartUrl: null, check: null,
});

const line = (id: string, itemId: string, extra: Partial<ShoppingListEntry> = {}): ShoppingListEntry => ({
  ...shoppingListEntry({ id, itemId, quantity: 1, source: 'manual', purchasedAt: null }),
  sent: 0,
  ...extra,
});

const groupedLine = line('g', 'jif', {
  group: {
    id: 'pb',
    name: 'Peanut butter',
    rule: 'favorite',
    ruleConfirmed: true,
    members: [{ itemId: 'jif', productId: 'product-jif', name: 'Jif', onHand: 1 }],
  },
});

interface Setup { stores: ReturnType<typeof store>[]; puts: string[]; listBody: () => string }

const setup = (stores: ReturnType<typeof store>[], rows: ShoppingListEntry[] = [line('a', 'peas')]): Setup => {
  const state: Setup = { stores, puts: [], listBody: () => '' };
  let current = rows;
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url === '/api/providers') return Promise.resolve(json([]));
    if (url === '/api/stores') {
      return Promise.resolve(json({ stores: state.stores, defaultStoreId: null, lookupsEnabled: false, canConnect: false }));
    }
    const target = /^\/api\/(products|groups)\/([\w-]+)\/stores$/.exec(url);
    if (target) {
      if (method === 'PUT') {
        const ids = (JSON.parse(String(init?.body)) as { storeIds: string[] }).storeIds;
        state.puts.push(url);
        current = current.map((r) => (url.includes(r.itemId) || (r.group && url.includes(`/groups/${r.group.id}/`)) ? { ...r, storeIds: ids } : r));
        return Promise.resolve(json({ storeIds: ids, groupStoreIds: [], effectiveStoreIds: ids }));
      }
      return Promise.resolve(json({ storeIds: [], groupStoreIds: [], effectiveStoreIds: [] }));
    }
    if (url.includes('status=1')) return Promise.resolve(new Response('{}', { status: 404 }));
    if (url.startsWith('/api/shopping-list') && method === 'GET') return Promise.resolve(json(current));
    if (url === '/api/inventory') {
      return Promise.resolve(json([inventoryItem('peas', 'Green Peas'), inventoryItem('jif', 'Jif')]));
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return state;
};

const renderPage = () => render(
  <>
    <ToastHost />
    <MemoryRouter>
      <ShoppingListPage />
    </MemoryRouter>
  </>,
);

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: /prefers-reduced-motion/.test(query), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }) as unknown as MediaQueryList);
});

describe('Shopping list add stores prompt', () => {
  it('shows with no stores and links to Stores in household settings', async () => {
    setup([]);
    renderPage();
    const link = await screen.findByRole('link', { name: 'Add stores' });
    expect(link.getAttribute('href')).toBe('/household#stores');
    expect(screen.queryByRole('button', { name: /^All \d/ })).toBeNull();
  });

  it('stays dismissed after a reload', async () => {
    setup([]);
    const first = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss add stores prompt' }));
    expect(screen.queryByRole('link', { name: 'Add stores' })).toBeNull();
    first.unmount();
    renderPage();
    await screen.findByRole('group', { name: 'Green Peas' });
    expect(screen.queryByRole('link', { name: 'Add stores' })).toBeNull();
  });

  it('is replaced by the chips once a store exists', async () => {
    setup([store('smiths', "Smith's", 0)]);
    renderPage();
    expect(await screen.findByRole('button', { name: /^All \d/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Add stores' })).toBeNull();
  });
});

describe('Shopping list row menu Where to buy', () => {
  it('opens the product sheet and shows the saved tag on the row', async () => {
    const api = setup([store('smiths', "Smith's", 0)]);
    renderPage();
    const row = await screen.findByRole('group', { name: 'Green Peas' });
    fireEvent.click(within(row).getByRole('button', { name: 'Actions for Green Peas' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Where to buy' }));
    fireEvent.click(await screen.findByRole('switch', { name: "Smith's" }));
    await waitFor(() => expect(api.puts).toEqual(['/api/products/product-peas/stores']));
    await waitFor(() => expect(within(screen.getAllByRole('group', { name: 'Green Peas' })[0]!).getByText("Smith's")).toBeTruthy());
  });

  it('opens the group sheet for a group row', async () => {
    const api = setup([store('smiths', "Smith's", 0)], [groupedLine]);
    renderPage();
    const row = await screen.findByRole('group', { name: 'Jif' });
    fireEvent.click(within(row).getByRole('button', { name: 'Actions for Jif' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Where to buy' }));
    expect(await screen.findByText('Where to buy Peanut butter')).toBeTruthy();
    fireEvent.click(await screen.findByRole('switch', { name: "Smith's" }));
    await waitFor(() => expect(api.puts).toEqual(['/api/groups/pb/stores']));
  });
});
