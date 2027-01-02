import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastHost } from '@stockbot/ui/primitives';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem, ShoppingListBoughtLine, ShoppingListEntry } from '@stockbot/shared/types';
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

const store = (id: string, name: string, position: number, linkedProvider: string | null = null) => ({
  id, name, kind: 'in_person', position, linkedProvider, locationId: null, locationChain: null, cartUrl: null, check: null,
});

const NAMES: Record<string, string> = { peas: 'Green Peas', rice: 'Brown Rice', tea: 'Green Tea' };

const boughtLine = (entry: ShoppingListEntry): ShoppingListBoughtLine => ({
  id: entry.id, itemId: entry.itemId, name: NAMES[entry.itemId] ?? '', quantity: entry.quantity,
  source: entry.source, purchasedAt: '2027-01-02T01:16:00Z',
  ...(entry.storeIds ? { storeIds: entry.storeIds } : {}),
});

const line = (id: string, itemId: string, storeIds?: string[]): ShoppingListEntry => ({
  ...shoppingListEntry({ id, itemId, quantity: 1, source: 'manual', purchasedAt: null }),
  sent: 0,
  ...(storeIds ? { storeIds } : {}),
});

const defaultRows = (): ShoppingListEntry[] => [
  line('a', 'peas', ['smiths']),
  line('b', 'rice', ['smiths', 'costco']),
  line('c', 'tea'),
];

interface SetupOptions {
  /** Lines already marked bought this trip. */
  bought?: ShoppingListEntry[];
  /** Links Smith's to the Kroger cart. */
  smithsCart?: boolean;
}

const setup = (initialRows: ShoppingListEntry[] = defaultRows(), options: SetupOptions = {}) => {
  let rows = initialRows;
  let bought = options.bought ?? [];
  const groupTags: Record<string, string[]> = { 'grp-tea': ['smiths'] };
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url === '/api/providers') return Promise.resolve(json([]));
    if (url === '/api/stores') {
      return Promise.resolve(json({
        stores: [store('smiths', "Smith's", 0, options.smithsCart === true ? 'kroger' : null), store('costco', 'Costco', 1)],
        defaultStoreId: null, lookupsEnabled: false, canConnect: false,
      }));
    }
    const groupTagged = /^\/api\/groups\/([\w-]+)\/stores$/.exec(url);
    if (groupTagged) {
      const groupId = groupTagged[1] ?? '';
      if (method === 'PUT') {
        const ids = (JSON.parse(String(init?.body)) as { storeIds: string[] }).storeIds;
        groupTags[groupId] = ids;
        rows = rows.map((r) => (r.group?.id === groupId ? { ...r, storeIds: ids } : r));
      }
      return Promise.resolve(json({ storeIds: groupTags[groupId] ?? [] }));
    }
    const tagged = /^\/api\/products\/product-(\w+)\/stores$/.exec(url);
    if (tagged) {
      const itemId = tagged[1] ?? '';
      if (method === 'PUT') {
        const ids = (JSON.parse(String(init?.body)) as { storeIds: string[] }).storeIds;
        rows = rows.map((r) => (r.itemId === itemId ? { ...r, storeIds: ids } : r));
      }
      return Promise.resolve(json({ storeIds: [], groupStoreIds: [], effectiveStoreIds: [] }));
    }
    const patched = /^\/api\/shopping-list\/items\/(\w+)$/.exec(url);
    if (patched && method === 'PATCH') {
      const id = patched[1];
      const { purchased } = JSON.parse(String(init?.body)) as { purchased: boolean };
      if (purchased) {
        bought = [...rows.filter((r) => r.id === id), ...bought];
        rows = rows.filter((r) => r.id !== id);
      } else {
        rows = [...rows, ...bought.filter((r) => r.id === id)];
        bought = bought.filter((r) => r.id !== id);
      }
      return Promise.resolve(json({}));
    }
    if (url === '/api/shopping-list/bought') return Promise.resolve(json({ items: bought.map(boughtLine) }));
    if (url.includes('status=1')) return Promise.resolve(new Response('{}', { status: 404 }));
    if (url.startsWith('/api/shopping-list') && method === 'GET') return Promise.resolve(json(rows));
    if (url === '/api/inventory') {
      return Promise.resolve(json([inventoryItem('peas', 'Green Peas'), inventoryItem('rice', 'Brown Rice'), inventoryItem('tea', 'Green Tea')]));
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <>
      <ToastHost />
      <MemoryRouter>
        <ShoppingListPage />
      </MemoryRouter>
    </>,
  );
  return { fetchMock, groupTags };
};

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: /prefers-reduced-motion/.test(query), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }) as unknown as MediaQueryList);
});

const chipButton = (name: string) => screen.findByRole('button', { name });

describe('Shopping list store chips', () => {
  it('lists untagged lines under No store yet on All, without the has-it button', async () => {
    setup();
    const noStore = await screen.findByRole('region', { name: 'No store yet' });
    expect(within(noStore).getByRole('group', { name: 'Green Tea' })).toBeTruthy();
    expect(screen.getAllByRole('group', { name: 'Green Tea' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /has it$/ })).toBeNull();
  });

  it('search filters the No store yet section on a store chip', async () => {
    setup();
    fireEvent.click(await chipButton("Smith's 2"));
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.queryByRole('group', { name: 'Green Tea' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'No store yet' })).toBeNull();
    fireEvent.change(search, { target: { value: 'tea' } });
    expect(screen.getByRole('group', { name: 'Green Tea' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Green Peas' })).toBeNull();
  });

  it('shows counts and filters the list by store', async () => {
    setup();
    fireEvent.click(await chipButton("Smith's 2"));
    expect(screen.getByRole('group', { name: 'Green Peas' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Brown Rice' })).toBeTruthy();
    const noStore = screen.getByRole('region', { name: 'No store yet' });
    expect(within(noStore).getByRole('group', { name: 'Green Tea' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Costco 1' }));
    expect(screen.queryByRole('group', { name: 'Green Peas' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Brown Rice' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All 3' })).toBeTruthy();
  });

  it('tags an untagged row for the store and moves it out of No store yet', async () => {
    setup();
    fireEvent.click(await chipButton('Costco 1'));
    fireEvent.click(await screen.findByRole('button', { name: 'Costco has it' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'No store yet' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Costco 2' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Green Tea' })).toBeTruthy();
  });

  it('marks an item bought with a button on a store chip, and it moves to Bought this trip on every chip', async () => {
    setup();
    fireEvent.click(await chipButton("Smith's 2"));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark Green Peas bought' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Green Peas' })).toBeNull());
    const section = await screen.findByRole('region', { name: 'Bought this trip' });
    expect(within(section).getByRole('listitem', { name: 'Green Peas' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'All 2' }));
    expect(screen.queryByRole('group', { name: 'Green Peas' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Brown Rice' })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Bought this trip' })).getByRole('listitem', { name: 'Green Peas' })).toBeTruthy();
  });

  it('never uses a checkbox to act, and offers Mark bought only on a store without a cart', async () => {
    setup(defaultRows(), { smithsCart: true });
    await chipButton('All 3');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Mark .+ bought$/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Smith's 2/ }));
    expect(screen.getByRole('group', { name: 'Green Peas' })).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Mark .+ bought$/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Costco 1' }));
    expect(screen.getByRole('button', { name: 'Mark Brown Rice bought' })).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('shows lines already bought this trip on the cart store and moves one back to the list', async () => {
    const peas = line('a', 'peas', ['smiths']);
    const tea = line('c', 'tea');
    const { fetchMock } = setup([line('b', 'rice', ['smiths', 'costco'])], { bought: [peas, tea], smithsCart: true });
    fireEvent.click(await screen.findByRole('button', { name: /^Smith's 1/ }));
    const section = await screen.findByRole('region', { name: 'Bought this trip' });
    expect(within(section).getByRole('heading', { name: 'Bought this trip (2)' })).toBeTruthy();
    expect(within(section).getByRole('listitem', { name: 'Green Tea' })).toBeTruthy();

    fireEvent.click(within(section).getByRole('button', { name: 'Move Green Peas back to the list' }));
    await waitFor(() => expect(screen.getByRole('group', { name: 'Green Peas' })).toBeTruthy());
    const patch = fetchMock.mock.calls.find(([input, init]) => String(input) === '/api/shopping-list/items/a' && init?.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ purchased: false });
    const after = screen.getByRole('region', { name: 'Bought this trip' });
    expect(within(after).queryByRole('listitem', { name: 'Green Peas' })).toBeNull();
    expect(within(after).getByRole('listitem', { name: 'Green Tea' })).toBeTruthy();
  });

  it('on a store chip, Bought this trip leaves out lines tagged only for other stores', async () => {
    setup([line('c', 'tea')], { bought: [line('a', 'peas', ['smiths']), line('b', 'rice', ['costco'])] });
    fireEvent.click(await chipButton('Costco 0'));
    const section = await screen.findByRole('region', { name: 'Bought this trip' });
    expect(within(section).getByRole('listitem', { name: 'Brown Rice' })).toBeTruthy();
    expect(within(section).queryByRole('listitem', { name: 'Green Peas' })).toBeNull();
  });

  it('on a group row, has-it tags the group so every member keeps the store', async () => {
    const teaGroup = {
      id: 'grp-tea', name: 'Tea', rule: 'favorite', ruleConfirmed: true,
      members: [
        { itemId: 'tea', productId: 'product-tea', name: 'Green Tea', onHand: 0 },
        { itemId: 'rice', productId: 'product-rice', name: 'Brown Rice', onHand: 0 },
      ],
    } as NonNullable<ShoppingListEntry['group']>;
    const { fetchMock, groupTags } = setup([line('a', 'peas', ['smiths']), { ...line('g', 'tea'), group: teaGroup }]);
    fireEvent.click(await chipButton('Costco 0'));
    fireEvent.click(await screen.findByRole('button', { name: 'Costco has it' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'No store yet' })).toBeNull());

    expect(groupTags['grp-tea']).toEqual(['smiths', 'costco']);
    const productWrites = fetchMock.mock.calls.filter(([input, init]) => (
      /^\/api\/products\/.+\/stores$/.test(String(input)) && init?.method === 'PUT'
    ));
    expect(productWrites).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Costco 1' })).toBeTruthy();
  });

  it('explains an empty store chip, and only there', async () => {
    setup([line('a', 'peas', ['smiths']), line('c', 'tea')]);
    const sentence = 'Nothing on the list is for Costco yet.';
    expect(await chipButton('All 2')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Costco 0' }));
    const toSend = screen.getByRole('region', { name: 'To send' });
    expect(within(toSend).getByRole('status')).toHaveTextContent(sentence);
    expect(within(toSend).getByRole('button', { name: 'Add an item' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: "Smith's 1" }));
    expect(screen.queryByText(/Nothing on the list is for/)).toBeNull();
  });
});
