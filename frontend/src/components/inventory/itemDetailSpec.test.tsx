import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StrictMode, useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, Route, Routes, RouterProvider, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '@stockbot/shared/types';
import { HouseholdSessionContext } from '../auth/householdSession';
import type { HouseholdSessionValue } from '../auth/householdSession';
import { syntheticGroup } from '../groups/syntheticGroup';
import { GroupRow } from './GroupRow';
import { InventoryPage } from './InventoryPage';
import { ItemDetailSheet } from './ItemDetailSheet';
import { ListViewProvider } from './ListViewProvider';
import { useListView } from './listViewContext';
import { ProductPhoto } from './ProductPhoto';
import type { ListViewSnapshot } from './listViewState';
import type { ShelfGroupRow } from './shelf';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  addEventListener() {}
  close() {}
}

const inventoryItem = (id: string, name: string, group?: InventoryItem['group']): InventoryItem => ({
  item: {
    id,
    userId: 'user-1',
    productId: `product-${id}`,
    product: { id: `product-${id}`, name, category: 'Pantry', unitOfMeasure: 'unit' },
    targetQuantity: null,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 1,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
  group,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const restockFor = (id: string, name: string, months: number) => ({
  household: { kind: 'months', value: 3 },
  householdLabel: '3 months',
  appliesTo: 1,
  itemCount: 1,
  notRestocked: 0,
  suggestionCount: 0,
  categories: [],
  items: [{
    itemId: id,
    productId: `product-${id}`,
    name,
    unit: 'unit',
    target: { kind: 'months', value: months },
    level: 'item',
    sourceLabel: 'For this item',
    valueLabel: `${months} months`,
    rowSource: 'For this item',
    chain: [],
    categories: [],
    setLabel: 'Change',
  }],
});

const productBody = (id: string, name: string) => ({
  id: `product-${id}`,
  name,
  category: 'Pantry',
  unitOfMeasure: 'unit',
  createdAt: '2026-01-01T00:00:00Z',
  barcodes: ['000111222333'],
});

function installFetch(items: InventoryItem[], options?: { restockMonths?: number; fail?: boolean; historyFails?: boolean }) {
  let paneLoaded = false;
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (options?.fail) return Promise.resolve(json({ error: 'Unable to load inventory.' }, 500));
    if (url === '/api/inventory') return Promise.resolve(json(items));
    if (url.startsWith('/api/products/')) paneLoaded = true;
    // The pane's own load reads history, then the product; once the product is requested, the History section's read is the one that fails.
    if (options?.historyFails && paneLoaded && /^\/api\/items\/[^/]+\/history$/.test(url)) {
      return Promise.resolve(json({ error: 'Unable to load history.' }, 500));
    }
    if (/^\/api\/items\/[^/]+\/history$/.test(url)) {
      const id = url.split('/')[3] ?? 'item';
      return Promise.resolve(json({ kind: 'product', id, productId: `product-${id}`, shelved: false, name: 'Item', onHand: 0, pace: { known: false, daysLeftKnown: false, sparkline: [] }, moves: [] }));
    }
    if (url === '/api/restock' && items[0] && options?.restockMonths !== undefined) {
      return Promise.resolve(json(restockFor(items[0].item.id, items[0].item.product.name, options.restockMonths)));
    }
    const product = url.match(/^\/api\/products\/product-(.+)$/);
    if (product?.[1]) {
      const productId = product[1];
      const item = items.find((entry) => entry.item.id === productId);
      return Promise.resolve(json(productBody(productId, item?.item.product.name ?? 'Gone')));
    }
    if (/\/instances$/.test(url)) return Promise.resolve(json([]));
    if (url === '/api/settings/supply') return Promise.resolve(json({ months: 3, opening: false, wipePhrase: 'WIPE INVENTORY' }));
    return Promise.resolve(json([]));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="loc">{`${location.pathname}${location.search}`}</output>;
}

function renderInventory(path = '/inventory') {
  return render(
    <>
      <MemoryRouter initialEntries={[path]}>
        <ListViewProvider>
          <LocationProbe />
          <Routes>
            <Route path="/inventory" element={<InventoryPage />} />
            <Route path="/inventory/:itemId/history" element={<p>Item history</p>} />
            <Route path="/history" element={<p>Ledger</p>} />
          </Routes>
        </ListViewProvider>
      </MemoryRouter>
    </>,
  );
}

function renderInventoryRouter(path: string) {
  const router = createMemoryRouter(
    [{
      path: '/inventory',
      element: (
        <>
          <LocationProbe />
          <InventoryPage />
        </>
      ),
    }],
    { initialEntries: [path] },
  );
  render(
    <>
      <ListViewProvider>
        <RouterProvider router={router} />
      </ListViewProvider>
    </>,
  );
  return router;
}

const groupRow = (withItem: boolean): ShelfGroupRow => ({
  kind: 'group',
  id: 'group-1',
    group: syntheticGroup({
      id: 'group-1',
      name: 'Beans',
      ruleConfirmed: true,
    }),
  members: [{
    productId: 'product-loose',
    name: 'Loose beans',
    onHand: 0,
    nearExpiryCount: 0,
    expiredCount: 0,
    itemId: withItem ? 'item-loose' : undefined,
  }],
  photoName: 'Beans',
  quantity: 'Out',
  pooled: false,
  note: { text: 'Pooled group · 1 product', warn: false },
  goalWarning: null,
});

beforeEach(() => {
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
});

describe('item detail sheet', () => {
  it('spec 01: a row body click opens the sheet at ?item=', async () => {
    installFetch([inventoryItem('bread', 'Sourdough')]);
    renderInventory();
    fireEvent.click(await screen.findByRole('link', { name: 'Details for Sourdough' }));
    expect(screen.getByTestId('loc')).toHaveTextContent('/inventory?item=bread');
    expect(await screen.findByRole('dialog', { name: 'Sourdough' })).toBeInTheDocument();
  });

  it('spec 02: the open control focus style is defined for keyboard users', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'shelf.css'), 'utf8');
    expect(css).toMatch(/\.shelf-open:focus-visible/);
  });

  it('spec 08: Close from a deep link removes item without a history entry', async () => {
    installFetch([inventoryItem('bread', 'Sourdough')]);
    renderInventory('/inventory?item=bread');
    const dialog = await screen.findByRole('dialog', { name: 'Sourdough' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('loc')).toHaveTextContent('/inventory');
    expect(screen.getByTestId('loc').textContent).not.toContain('item=');
  });

  it('spec 09: an unknown item shows the gone message only after the list loads', async () => {
    let release: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/inventory') return pending;
      if (url === '/api/items/missing/history') return Promise.resolve(json({ error: 'Not found' }, 404));
      return Promise.resolve(json([]));
    }));
    renderInventory('/inventory?item=missing');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText('This product is no longer in your inventory.')).not.toBeInTheDocument();
    expect(dialog.querySelector('.item-detail-title-skeleton')).not.toBeNull();
    release(json([]));
    expect(await screen.findByText('This product is no longer in your inventory.')).toHaveAttribute('role', 'status');
  });

  it('opens a wiped item that is absent from the inventory list', async () => {
    let release: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/inventory') return pending;
      if (url === '/api/items/wiped/history') return Promise.resolve(json({ kind: 'product', id: 'wiped', productId: 'product-wiped', shelved: true, name: 'Wiped beans', onHand: 0, pace: { known: false, daysLeftKnown: false, sparkline: [] }, moves: [] }));
      if (url === '/api/products/product-wiped') return Promise.resolve(json(productBody('wiped', 'Wiped beans')));
      if (url === '/api/settings/supply') return Promise.resolve(json({ months: 3, opening: false }));
      return Promise.resolve(json([]));
    }));
    renderInventory('/inventory?item=wiped');
    const dialog = await screen.findByRole('dialog', { name: 'Wiped beans' });
    expect(within(dialog).getByText('None')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Stock out' })).toBeDisabled();
    expect(within(dialog).queryByText('This product is no longer in your inventory.')).not.toBeInTheDocument();
    expect(dialog.querySelector('.item-detail-target-slot')).toBeNull();
    release(json([]));
  });

  it('spec 10: a deep-link close focuses the matching row', async () => {
    installFetch([inventoryItem('bread', 'Sourdough')]);
    renderInventory('/inventory?item=bread');
    const dialog = await screen.findByRole('dialog', { name: 'Sourdough' });
    await waitFor(() => expect(dialog.querySelector('.item-detail-title')).toHaveFocus());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Details for Sourdough' })).toHaveFocus());
  });

  it('spec R16: Back from a deep-linked sheet stays on /inventory and drops item', async () => {
    installFetch([inventoryItem('bread', 'Sourdough')]);
    const router = renderInventoryRouter('/inventory?filter=low&item=bread');
    await screen.findByRole('dialog', { name: 'Sourdough' });
    void router.navigate(-1);
    await waitFor(() => {
      expect(screen.getByTestId('loc').textContent).toBe('/inventory?filter=low');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('spec R16: Back from a deep-linked restock editor closes overlays in order', async () => {
    installFetch([inventoryItem('bread', 'Sourdough')], { restockMonths: 3 });
    const router = renderInventoryRouter('/inventory?item=bread');
    const sheet = await screen.findByRole('dialog', { name: 'Sourdough' });
    fireEvent.click(await within(sheet).findByRole('button', { name: /Change|Set for this item/ }));
    await screen.findByRole('dialog', { name: /Restock target/ });
    void router.navigate(-1);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Restock target/ })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Sourdough' })).toBeInTheDocument();
    void router.navigate(-1);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(router.state.location.search).not.toContain('item=');
    });
  });

  it('spec 11: the sheet orders stock, restock, history, product facts and packages', async () => {
    installFetch([inventoryItem('bread', 'Sourdough', {
      id: 'group-1',
      name: 'Bakery',
      rule: 'same_as_ran_out',
      ruleConfirmed: true,
      onHand: 1,
      memberCount: 1,
      members: [],
    })], { restockMonths: 3 });
    renderInventory('/inventory?item=bread');
    const dialog = await screen.findByRole('dialog', { name: 'Sourdough' });
    expect(await within(dialog).findByText('Bakery')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open group settings ›' })).toHaveAttribute('href', '/groups/group-1');
    expect(await within(dialog).findByText('000111222333')).toBeInTheDocument();
    expect(within(dialog).getByText('Barcode')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /^Product details/ }));
    expect(await within(dialog).findByRole('button', { name: 'Edit product' })).toBeInTheDocument();
    await within(dialog).findByRole('heading', { name: /^Package details/ });
    const order = ['Restock', 'History', 'Product details', 'Package details'];
    const headings = within(dialog).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
    const positions = order.map((title) => headings.findIndex((text) => text.startsWith(title)));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(within(dialog).queryByText('No expiration date')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Expires/)).not.toBeInTheDocument();
  });

  it('still offers the restock target when the history cannot load', async () => {
    // An earlier test's history read can finish after the global cleanup and leave a saved copy, which
    // would give the pane a pace view and so a "Change target" button instead of the failure card.
    localStorage.clear();
    installFetch([inventoryItem('bread', 'Sourdough')], { restockMonths: 3, historyFails: true });
    renderInventory('/inventory?item=bread');
    const dialog = await screen.findByRole('dialog', { name: 'Sourdough' });
    const opener = await within(dialog).findByRole('button', { name: 'Change' });
    expect(opener).toHaveAttribute('id', 'item-detail-target-opener');
    expect(within(dialog).getByText('3 months')).toBeInTheDocument();
    expect(dialog.querySelector('.item-detail-block-skeleton')).toBeNull();
  });

  it('spec 12: a detail photo with no image says No photo', () => {
    render(
      <>
        <ProductPhoto name="Sourdough" detail />
      </>,
    );
    expect(screen.getByText('No photo')).toBeInTheDocument();
    expect(screen.getByLabelText('No photo of Sourdough')).toBeInTheDocument();
  });

  it('spec 15: the known-at line shows only when this mount already loaded data', async () => {
    const item = inventoryItem('bread', 'Sourdough');
    const props = {
      itemId: 'bread',
      item,
      instances: null,
      barcodes: null,
      historyRevision: 0,
      loading: false,
      loadError: '',
      knownAt: '3:04 PM',
      groupName: null,
      groupId: null,
      restockItem: null,
      section: null,
      child: null,
      onClose: () => {},
      onEditTarget: () => {},
      onOpenCategory: () => {},
      onRemoveCategory: () => {},
      onAddToGroup: () => {},
      onHandChange: () => {},
      onQuietSaved: () => {},
    };
    const { rerender } = render(
      <>
        <MemoryRouter>
          <ItemDetailSheet {...props} offlineWithData={false} />
        </MemoryRouter>
      </>,
    );
    expect(await screen.findByRole('dialog', { name: 'Sourdough' })).toBeInTheDocument();
    expect(screen.queryByText(/You're offline/)).not.toBeInTheDocument();
    rerender(
      <>
        <MemoryRouter>
          <ItemDetailSheet {...props} offlineWithData />
        </MemoryRouter>
      </>,
    );
    expect(screen.getByRole('status')).toHaveTextContent("You're offline. This is what we knew at 3:04 PM.");
  });

  it('keeps the same stock controls from the cached preview to the loaded item', async () => {
    const item = inventoryItem('bread', 'Sourdough');
    installFetch([item]);
    const props = {
      itemId: 'bread',
      instances: null,
      barcodes: null,
      historyRevision: 0,
      loadError: '',
      offlineWithData: false,
      knownAt: '',
      groupName: null,
      groupId: null,
      restockItem: null,
      section: null,
      child: null,
      onClose: () => {},
      onEditTarget: () => {},
      onOpenCategory: () => {},
      onRemoveCategory: () => {},
      onAddToGroup: () => {},
      onHandChange: () => {},
      onQuietSaved: () => {},
    };
    const { rerender } = render(
      <MemoryRouter>
        <ItemDetailSheet {...props} item={null} previewItem={item} loading />
      </MemoryRouter>,
    );
    const previewButton = screen.getByRole('button', { name: 'Stock in' });
    expect(previewButton).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Loading item details…');

    rerender(
      <MemoryRouter>
        <ItemDetailSheet {...props} item={item} previewItem={null} loading={false} />
      </MemoryRouter>,
    );
    const loadedButton = screen.getByRole('button', { name: 'Stock in' });
    expect(loadedButton).toBe(previewButton);
    expect(loadedButton).toBeEnabled();
    expect(screen.queryByText('Loading item details…')).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'History' })).toBeInTheDocument();
  });

  it('spec 13: nothing on hand disables Stock out', async () => {
    const empty = inventoryItem('bread', 'Sourdough');
    empty.instanceCount = 0;
    installFetch([empty]);
    renderInventory('/inventory?item=bread');
    const dialog = await screen.findByRole('dialog', { name: 'Sourdough' });
    expect(await within(dialog).findByText('There is nothing on hand.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Stock out' })).toBeDisabled();
  });

  it('spec 16: a sheet whose item disappeared shows the gone status and focuses it', async () => {
    const item = inventoryItem('bread', 'Sourdough');
    const props = {
      itemId: 'bread',
      instances: null,
      barcodes: null,
      historyRevision: 0,
      loading: false,
      loadError: '',
      offlineWithData: false,
      knownAt: '',
      groupName: null,
      groupId: null,
      restockItem: null,
      section: null,
      child: null,
      onClose: () => {},
      onEditTarget: () => {},
      onOpenCategory: () => {},
      onRemoveCategory: () => {},
      onAddToGroup: () => {},
      onHandChange: () => {},
      onQuietSaved: () => {},
    };
    const { rerender } = render(
      <>
        <MemoryRouter>
          <ItemDetailSheet {...props} item={item} />
        </MemoryRouter>
      </>,
    );
    expect(await screen.findByRole('dialog', { name: 'Sourdough' })).toBeInTheDocument();
    rerender(
      <>
        <MemoryRouter>
          <ItemDetailSheet {...props} item={null} />
        </MemoryRouter>
      </>,
    );
    const gone = await screen.findByText('This product is no longer in your inventory.');
    expect(gone).toHaveAttribute('role', 'status');
    await waitFor(() => expect(gone).toHaveFocus());
  });

  it('spec 18: the editor shows the opened product target', async () => {
    installFetch([inventoryItem('bread', 'Sourdough')], { restockMonths: 4 });
    renderInventory('/inventory?item=bread');
    const sheet = await screen.findByRole('dialog', { name: 'Sourdough' });
    fireEvent.click(await within(sheet).findByRole('button', { name: /Change|Set for this item/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Restock target for Sourdough' });
    expect(within(dialog).getByLabelText('Months')).toHaveValue('4');
  });

  it('spec 36: opening an item drops review and suggestion, and a suggestion drops item', async () => {
    installFetch([inventoryItem('bread', 'Sourdough')]);
    renderInventory('/inventory?review=1&suggestion=sug-1');
    await screen.findByRole('link', { name: 'Details for Sourdough' });
    fireEvent.click(screen.getByRole('link', { name: 'Details for Sourdough' }));
    await waitFor(() => {
      const loc = screen.getByTestId('loc').textContent;
      expect(loc).toContain('item=bread');
      expect(loc).not.toContain('review=');
      expect(loc).not.toContain('suggestion=');
    });
  });
});

describe('group members without an item row', () => {
  it('spec 07 and spec 32: a member with no itemId has no open control and no menu', () => {
    const onOpenMember = vi.fn();
    render(
      <>
        <MemoryRouter>
          <GroupRow
            row={groupRow(false)}
            expanded
            onToggle={vi.fn()}
            onOpenMember={onOpenMember}
          />
        </MemoryRouter>
      </>,
    );
    const member = document.querySelector('.shelf-member') as HTMLElement;
    expect(member.className).not.toContain('is-openable');
    expect(within(member).getByText('Loose beans')).toBeInTheDocument();
    expect(within(member).queryByRole('button')).not.toBeInTheDocument();
    expect(within(member).queryByRole('link')).not.toBeInTheDocument();
    fireEvent.click(member);
    expect(onOpenMember).not.toHaveBeenCalled();
  });

  it('spec 07: a member with an item row opens that item', async () => {
    const loose = inventoryItem('item-loose', 'Loose beans', {
      id: 'group-1',
      name: 'Beans',
      rule: 'same_as_ran_out',
      ruleConfirmed: true,
      onHand: 1,
      memberCount: 1,
      members: [{ productId: 'product-item-loose', name: 'Loose beans', onHand: 1 }],
    });
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/inventory') return Promise.resolve(json([loose]));
      if (/^\/api\/items\/[^/]+\/history$/.test(url)) return Promise.resolve(json({ kind: 'product', id: 'item-loose', productId: 'product-item-loose', shelved: false, name: 'Loose beans', onHand: 0, pace: { known: false, daysLeftKnown: false, sparkline: [] }, moves: [] }));
      if (url === '/api/groups') {
        return Promise.resolve(json([syntheticGroup({
          id: 'group-1',
          name: 'Beans',
          rule: 'same_as_ran_out',
          ruleConfirmed: true,
          members: [{ productId: 'product-item-loose', itemId: 'item-loose', name: 'Loose beans', onHand: 1, sizeKind: null, size: null }],
        })]));
      }
      if (url === '/api/restock') return Promise.resolve(json(restockFor('item-loose', 'Loose beans', 3)));
      if (url === '/api/products/product-item-loose') {
        return Promise.resolve(json(productBody('item-loose', 'Loose beans')));
      }
      if (/\/instances$/.test(url)) return Promise.resolve(json([]));
      if (url === '/api/settings/supply') return Promise.resolve(json({ months: 3, opening: false, wipePhrase: 'WIPE INVENTORY' }));
      return Promise.resolve(json([]));
    }));
    renderInventory('/inventory?filter=groups');
    await screen.findByRole('button', { name: 'Expand Beans' });
    fireEvent.click(screen.getByRole('button', { name: 'Expand Beans' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Details for Loose beans' }));
    expect(screen.getByTestId('loc')).toHaveTextContent('/inventory?filter=groups&item=item-loose');
    expect(await screen.findByRole('dialog', { name: 'Loose beans' })).toBeInTheDocument();
  });
});

describe('list view provider', () => {
  const sample = (): ListViewSnapshot => ({
    scrollTop: 10,
    listHeight: 20,
    search: 'oats',
    filter: 'low',
    expandedGroupId: 'g',
    lastItemId: 'item-1',
    before: [],
    after: [],
    itemOffset: 0,
    savedAt: Date.now(),
  });

  it('spec 23: switching household clears the saved view and nothing is written to storage', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const Harness = ({ householdId }: { householdId: string }) => {
      const session: HouseholdSessionValue = {
        required: true,
        logout: () => {},
        replaceAuth: () => {},
        auth: {
          user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
          kind: 'account',
          memberships: [],
          households: [],
          activeHouseholdId: householdId,
          operator: false,
        },
      };
      return (
        <HouseholdSessionContext.Provider value={session}>
          <ListViewProvider>
            <Probe />
          </ListViewProvider>
        </HouseholdSessionContext.Provider>
      );
    };
    function Probe() {
      const api = useListView();
      const [label, setLabel] = useState('empty');
      return (
        <>
          <button type="button" onClick={() => { api.save(sample()); setLabel('saved'); }}>Save view</button>
          <button type="button" onClick={() => setLabel(api.peek()?.search ?? 'empty')}>Read view</button>
          <output>{label}</output>
        </>
      );
    }
    const { rerender } = render(<Harness householdId="house-a" />);
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }));
    fireEvent.click(screen.getByRole('button', { name: 'Read view' }));
    expect(screen.getByText('oats')).toBeInTheDocument();
    rerender(<Harness householdId="house-b" />);
    fireEvent.click(screen.getByRole('button', { name: 'Read view' }));
    expect(screen.getByText('empty')).toBeInTheDocument();
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});

describe('restore once', () => {
  it('spec 38: StrictMode keeps the snapshot until the load that replaces the placeholder', async () => {
    const scroller = document.createElement('main');
    scroller.className = 'app-shell-main';
    const shell = document.createElement('div');
    shell.className = 'app-shell';
    shell.appendChild(scroller);
    document.body.appendChild(shell);
    Object.defineProperty(scroller, 'scrollHeight', { value: 4000, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 800, configurable: true });

    const session: HouseholdSessionValue = {
      required: true,
      logout: () => {},
      replaceAuth: () => {},
      auth: {
        user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
        kind: 'account',
        memberships: [],
        households: [],
        activeHouseholdId: 'house-a',
        operator: false,
      },
    };
    function Seed() {
      const api = useListView();
      return (
        <button
          type="button"
          onClick={() => api.save({
            scrollTop: 640,
            listHeight: 1800,
            search: 'Sour',
            filter: '',
            expandedGroupId: null,
            lastItemId: 'bread',
            before: [],
            after: [],
            itemOffset: 0,
            savedAt: Date.now(),
          })}
        >
          Seed
        </button>
      );
    }
    installFetch([inventoryItem('bread', 'Sourdough')]);
    const { rerender } = render(
      <>
        <HouseholdSessionContext.Provider value={session}>
          <ListViewProvider>
            <Seed />
          </ListViewProvider>
        </HouseholdSessionContext.Provider>
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Seed' }));
    rerender(
      <>
        <HouseholdSessionContext.Provider value={session}>
          <ListViewProvider>
            <StrictMode>
              <MemoryRouter initialEntries={['/inventory']}>
                <InventoryPage />
              </MemoryRouter>
            </StrictMode>
          </ListViewProvider>
        </HouseholdSessionContext.Provider>
      </>,
    );
    expect(await screen.findByRole('link', { name: 'Details for Sourdough' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('Sour')).toBeInTheDocument();
    expect(scroller.scrollTop).toBe(640);
    shell.remove();
  });

  it('spec 39: a failed return keeps the saved search for the retry', async () => {
    const session: HouseholdSessionValue = {
      required: true,
      logout: () => {},
      replaceAuth: () => {},
      auth: {
        user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
        kind: 'account',
        memberships: [],
        households: [],
        activeHouseholdId: 'house-a',
        operator: false,
      },
    };
    let fail = true;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/inventory') {
        return fail
          ? Promise.resolve(json({ error: 'Unable to load inventory.' }, 500))
          : Promise.resolve(json([inventoryItem('bread', 'Sourdough')]));
      }
      if (url.startsWith('/api/products/product-')) return Promise.resolve(json(productBody('bread', 'Sourdough')));
      if (/\/instances$/.test(url)) return Promise.resolve(json([]));
      if (url === '/api/settings/supply') return Promise.resolve(json({ months: 3, opening: false, wipePhrase: 'WIPE INVENTORY' }));
      return Promise.resolve(json([]));
    }));
    function Seed({ onReady }: { onReady: () => void }) {
      const api = useListView();
      return (
        <button
          type="button"
          onClick={() => {
            api.save({
              scrollTop: 0,
              listHeight: 100,
              search: 'Sour',
              filter: '',
              expandedGroupId: null,
              lastItemId: null,
              before: [],
              after: [],
              itemOffset: 0,
              savedAt: Date.now(),
            });
            onReady();
          }}
        >
          Seed
        </button>
      );
    }
    const view = render(
      <>
        <HouseholdSessionContext.Provider value={session}>
          <ListViewProvider>
            <Seed onReady={() => {}} />
          </ListViewProvider>
        </HouseholdSessionContext.Provider>
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Seed' }));
    view.rerender(
      <>
        <HouseholdSessionContext.Provider value={session}>
          <ListViewProvider>
            <MemoryRouter initialEntries={['/inventory']}>
              <InventoryPage />
            </MemoryRouter>
          </ListViewProvider>
        </HouseholdSessionContext.Provider>
      </>,
    );
    expect(await screen.findByText('Unable to load inventory.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Sour')).toBeInTheDocument();
    fail = false;
    view.rerender(
      <>
        <HouseholdSessionContext.Provider value={session}>
          <ListViewProvider>
            <MemoryRouter initialEntries={['/history']}>
              <p>Away</p>
            </MemoryRouter>
          </ListViewProvider>
        </HouseholdSessionContext.Provider>
      </>,
    );
    view.rerender(
      <>
        <HouseholdSessionContext.Provider value={session}>
          <ListViewProvider>
            <MemoryRouter initialEntries={['/inventory']}>
              <InventoryPage />
            </MemoryRouter>
          </ListViewProvider>
        </HouseholdSessionContext.Provider>
      </>,
    );
    expect(await screen.findByRole('link', { name: 'Details for Sourdough' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('Sour')).toBeInTheDocument();
  });
});
