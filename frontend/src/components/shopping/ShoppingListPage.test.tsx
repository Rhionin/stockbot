import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastHost } from '@stockbot/ui/primitives';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem, OffListRow, ShoppingListEntry } from '@stockbot/shared/types';
import { getSession, resetStage1Client } from '../../api/client';
import { HOUSEHOLD_SWITCH_EVENT } from '../household/liveHints';
import { krogerAppCopy } from '@stockbot/shared/krogerAppCopy';
import * as providerList from '@stockbot/shared/providerList';
import { shoppingListEntry } from '../../testFixtures/wire';
import { ShoppingListPage } from './ShoppingListPage';
import { TRIP_BUY_SWAP_ERROR } from './tripBuyCopy';
import '../../App.css';

const inventoryItem = (id: string, name: string, targetQuantity: number | null): InventoryItem => ({
  item: {
    id,
    userId: 'user-1',
    productId: `product-${id}`,
    product: { id: `product-${id}`, name, category: 'Pantry', unitOfMeasure: 'boxes' },
    targetQuantity,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 1,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
});

/** Normative wire reason for trip-scoped skips (571-w3 §4.2; 679 §7). */
const OFF_LIST_REASON_ZERO_FOR_TRIP = 'zero_for_trip' as const satisfies OffListRow['offListReason'];

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    statusText: status >= 400 ? 'Request failed' : 'OK',
    headers: { 'Content-Type': 'application/json' },
  });

const renderPage = () => render(
  <>
    <ToastHost />
    <MemoryRouter>
      <ShoppingListPage />
    </MemoryRouter>
  </>,
);

const pickFromSheet = async (groupName: string, tileName: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Pick a different ${groupName}` }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('radio', { name: tileName }));
};

beforeEach(() => {
  // A real transition timeout can fire after this file's jsdom is gone.
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: /prefers-reduced-motion/.test(query),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
});

afterEach(() => {
  // The offline test pins navigator.onLine on the instance. Deleting that own
  // property brings back the browser's getter for the next test.
  Reflect.deleteProperty(window.navigator, 'onLine');
});

describe('ShoppingListPage', () => {
  it('renders derived and manual entries with product details and has no purchase button', async () => {
    const initialEntries: ShoppingListEntry[] = [
      shoppingListEntry({ id: '', itemId: 'rice', quantity: 2, source: 'auto', purchasedAt: null, note: 'replacing 2 you used' }),
      shoppingListEntry({ id: 'manual-1', itemId: 'tea', quantity: 3, source: 'manual', purchasedAt: null }),
    ];
    let purchased = false;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list' && init?.method === undefined) {
        return Promise.resolve(jsonResponse(purchased ? initialEntries.slice(0, 1) : initialEntries));
      }
      if (url === '/api/inventory') {
        return Promise.resolve(jsonResponse([
          inventoryItem('rice', 'Brown Rice', 3),
          inventoryItem('tea', 'Green Tea', null),
        ]));
      }
      if (url === '/api/shopping-list/items/manual-1') {
        expect(init?.method).toBe('PATCH');
        expect(init?.body).toBe(JSON.stringify({ purchased: true }));
        purchased = true;
        return Promise.resolve(jsonResponse({ ...initialEntries[1], purchasedAt: '2026-03-01T00:00:00Z' }));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    const table = await screen.findByRole('region', { name: 'Shopping plan entries' });
    expect(screen.getByRole('heading', { name: 'Shopping list' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update the list' })).toBeInTheDocument();
    expect(await within(table).findByText('Brown Rice')).toBeInTheDocument();
    expect(within(table).queryByText('Derived')).not.toBeInTheDocument();
    expect(await within(table).findByText('Green Tea')).toBeInTheDocument();
    expect(within(table).queryByText('replacing 2 you used')).not.toBeInTheDocument();
    expect(within(table).queryByText('Set a target quantity for automatic restocking.')).not.toBeInTheDocument();

    expect(screen.queryByRole('button', { name: /purchased/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start a new cart' })).not.toBeInTheDocument();
  });

  it('adds a manual item using the selected item and quantity', async () => {
    let entries: ShoppingListEntry[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list' && init?.method === undefined) return Promise.resolve(jsonResponse(entries));
      if (url === '/api/shopping-list/fill') return Promise.resolve(jsonResponse(entries));
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([inventoryItem('pasta', 'Pasta', null)]));
      if (url === '/api/shopping-list/items') {
        expect(init?.method).toBe('POST');
        expect(init?.body).toBe(JSON.stringify({ itemId: 'pasta', quantity: 4 }));
        const created = shoppingListEntry({ id: 'manual-pasta', itemId: 'pasta', quantity: 4, source: 'manual', purchasedAt: null });
        entries = [created];
        return Promise.resolve(jsonResponse(created, 201));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    expect(await screen.findByText('Build the list before sending it to your store.')).toBeInTheDocument();
    expect(screen.getByText("Sends these items to your store's cart.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update the list' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send to your store' })).toBeDisabled();
    expect(screen.queryByLabelText('Pantry item')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Update the list' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add an item' }));
    await screen.findByLabelText('Pantry item');
    fireEvent.change(screen.getByLabelText('Pantry item'), { target: { value: 'pasta' } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to shopping list' }));

    expect(await screen.findByText('4 boxes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update the list' })).toBeInTheDocument();
  });

  it('shows failed cart items in a notification and keeps them in the list', async () => {
    const entry = shoppingListEntry({ id: 'manual-1', itemId: 'tea', quantity: 2, source: 'manual', purchasedAt: null });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/session') {
        return Promise.resolve(jsonResponse({
          user: { id: 'user-1', email: 'admin@testhousehold.test', name: 'Admin' },
          kind: 'account',
          memberships: [{ householdId: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
          households: [{ id: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
          activeHouseholdId: 'hh-1',
          operator: false,
        }));
      }
      if (url === '/api/providers') {
        return Promise.resolve(jsonResponse([{
          id: 'kroger',
          displayName: 'Kroger',
          capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
          connectionState: 'connected',
          credentialsConfigured: true,
        }]));
      }
      if (url.startsWith('/api/shopping-list') && init?.method === undefined) return Promise.resolve(jsonResponse([entry]));
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([inventoryItem('tea', 'Green Tea', null)]));
      if (url === '/api/shopping-list/export') {
        return Promise.resolve(jsonResponse({ error: 'Kroger is not configured', code: 'conflict' }, 409));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    await getSession();
    renderPage();

    const table = await screen.findByRole('region', { name: 'Shopping plan entries' });
    expect(await within(table).findByText('Green Tea')).toBeInTheDocument();
    expect(screen.queryByLabelText('Client ID')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Client secret')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Redirect URI')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save credentials' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start a new cart' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send to Kroger' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /setup/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send to Kroger' }));

    expect(await screen.findByText(krogerAppCopy.linkNeed)).toBeInTheDocument();
    expect(screen.queryByText(/sent to Kroger/)).not.toBeInTheDocument();
    expect(await within(table).findByText('Green Tea')).toBeInTheDocument();
  });

  it('notes a sale without a preferred brand or an always-buy choice', async () => {
    const entry = shoppingListEntry({ id: 'auto-gv', itemId: 'gv', quantity: 1, source: 'auto', purchasedAt: null });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list' && method === 'GET') return Promise.resolve(jsonResponse([entry]));
      if (url === '/api/inventory') {
        return Promise.resolve(jsonResponse([
          inventoryItem('gv', 'Great Value Cut Green Beans', 4),
          inventoryItem('kr', 'Kroger Cut Green Beans', 4),
        ]));
      }
      if (url === '/api/shopping-list/deals' && method === 'PUT') {
        return Promise.resolve(jsonResponse({ itemId: 'kr', priceCents: 89, label: 'Noted sale' }));
      }
      if (url === '/api/shopping-list/export') {
        expect(init?.body).toBeUndefined();
        return Promise.resolve(jsonResponse({ exported: 1 }));
      }
      throw new Error(`Unexpected request: ${url} ${method}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    const saleTable = await screen.findByRole('region', { name: 'Shopping plan entries' });
    await within(saleTable).findByText('Great Value Cut Green Beans');
    expect(screen.queryByLabelText('Brand on sale')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Preferred brand for cut green beans')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Always buy this brand of cut green beans' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Take the deal/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'List tools' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Note a sale…' }));
    fireEvent.change(await screen.findByLabelText('Brand on sale'), { target: { value: 'kr' } });
    fireEvent.change(screen.getByLabelText('Sale price'), { target: { value: '8.99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Note sale' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/shopping-list/deals',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ itemId: 'kr', priceCents: 899, label: 'Noted sale' }) }),
    ));

    fireEvent.click(screen.getByRole('button', { name: 'Send to your store' }));
    expect(await screen.findByText('1 item sent to your store cart.')).toBeInTheDocument();
  });

  it('shows a group line with its rule and swap, and hides brand controls', async () => {
    const entry = shoppingListEntry({
      id: 'line-1',
      itemId: 'gv',
      quantity: 2,
      source: 'auto',
      purchasedAt: null,
      note: 'This is the one with the star.',
      group: {
        id: 'beans',
        name: 'Cut green beans',
        rule: 'favorite',
        ruleConfirmed: true,
        members: [
          { itemId: 'gv', productId: 'prod-gv', name: 'Great Value Cut Green Beans', onHand: 0 },
          { itemId: 'kr', productId: 'prod-kr', name: 'Kroger Cut Green Beans', onHand: 0 },
        ],
      },
    });
    let listItemId = entry.itemId;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list' && method === 'GET') {
        return Promise.resolve(jsonResponse([{ ...entry, itemId: listItemId }]));
      }
      if (url === '/api/inventory') {
        return Promise.resolve(jsonResponse([
          inventoryItem('gv', 'Great Value Cut Green Beans', null),
          inventoryItem('kr', 'Kroger Cut Green Beans', null),
        ]));
      }
      if (url === '/api/shopping-list/items/line-1/swap' && method === 'POST') {
        expect(init?.body).toBe(JSON.stringify({ itemId: 'kr' }));
        listItemId = 'kr';
        return Promise.resolve(jsonResponse({ ...entry, itemId: 'kr' }));
      }
      throw new Error(`Unexpected request: ${url} ${method}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    const table = await screen.findByRole('region', { name: 'Shopping plan entries' });
    // The region renders empty while the list loads, so wait for the line itself.
    expect(await within(table).findByText('Great Value Cut Green Beans')).toBeInTheDocument();
    expect(within(table).getByText('Cut green beans')).toBeInTheDocument();
    expect(within(table).queryByText('Always my favorite')).not.toBeInTheDocument();
    expect(within(table).queryByText('Pick a rule')).not.toBeInTheDocument();
    expect(within(table).queryByText('This is the one with the star.')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Preferred brand for cut green beans')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Always buy this brand of cut green beans' })).not.toBeInTheDocument();

    await pickFromSheet('Cut green beans', 'Kroger Cut Green Beans');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/shopping-list/items/line-1/swap',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ itemId: 'kr' }) }),
    ));
    await waitFor(() => expect(within(table).getByText('Kroger Cut Green Beans')).toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Shopping plan entries' })).toBeInTheDocument();
  });

  it('shows trip-buy size differentiators and hides This trip on a one-member group', async () => {
    const entries: ShoppingListEntry[] = [
      shoppingListEntry({
        id: 'line-collide',
        itemId: '664-a',
        quantity: 1,
        source: 'manual',
        purchasedAt: null,
        group: {
          id: 'g664',
          name: '664 Group Alpha',
          rule: 'favorite',
          ruleConfirmed: true,
          members: [
            {
              itemId: '664-a',
              productId: 'p664-a',
              name: 'KROGER CUT GREEN BEANS',
              netAmount: 14.5,
              netUnit: 'oz',
              onHand: 2,
              lastStockedAt: '2026-03-01T00:00:00Z',
            },
            {
              itemId: '664-b',
              productId: 'p664-b',
              name: 'Kroger Cut Green Beans',
              netAmount: 8,
              netUnit: 'oz',
              onHand: 0,
              lastStockedAt: '2026-04-01T00:00:00Z',
            },
          ],
        },
      }),
      shoppingListEntry({
        id: 'line-single',
        itemId: 'only',
        quantity: 1,
        source: 'manual',
        purchasedAt: null,
        group: {
          id: 'g-single',
          name: '664 Single',
          rule: 'favorite',
          ruleConfirmed: true,
          members: [{ itemId: 'only', productId: 'p-only', name: 'Only Product', onHand: 1 }],
        },
      }),
    ];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list') return Promise.resolve(jsonResponse(entries));
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
      throw new Error(`Unexpected request: ${url}`);
    }));
    renderPage();
    await screen.findByRole('region', { name: 'Shopping plan entries' });
    fireEvent.click(await screen.findByRole('button', { name: 'Pick a different 664 Group Alpha' }));
    const dialog = await screen.findByRole('dialog', { name: 'Which 664 group alpha this time?' });
    expect(within(dialog).getByRole('radio', { name: 'Kroger Cut Green Beans, 14.5 oz' })).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: 'Kroger Cut Green Beans, 8 oz' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pick a different 664 Single' })).not.toBeInTheDocument();
  });

  it('shows distinct photos without a second line and inline error when swap fails', async () => {
    const entry = shoppingListEntry({
      id: 'line-photos',
      itemId: 'photo-a',
      quantity: 1,
      source: 'manual',
      purchasedAt: null,
      group: {
        id: 'g-photos',
        name: '664 Photo Group',
        rule: 'favorite',
        ruleConfirmed: true,
        members: [
          {
            itemId: 'photo-a',
            productId: 'p-a',
            name: 'Alpha Beans',
            imageUrl: 'https://example.test/664-a.jpg',
            onHand: 0,
          },
          {
            itemId: 'photo-b',
            productId: 'p-b',
            name: 'Beta Beans',
            imageUrl: 'https://example.test/664-b.jpg',
            onHand: 0,
          },
        ],
      },
    });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list' && method === 'GET') return Promise.resolve(jsonResponse([entry]));
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
      if (url === '/api/shopping-list/items/line-photos/swap' && method === 'POST') {
        return Promise.resolve(jsonResponse({ error: 'swap failed' }, 500));
      }
      throw new Error(`Unexpected request: ${url} ${method}`);
    });
    let listGets = 0;
    const countingFetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/shopping-list' && method === 'GET') {
        listGets += 1;
        return fetchMock(input, init);
      }
      return fetchMock(input, init);
    });
    vi.stubGlobal('fetch', countingFetch);
    renderPage();
    const table = await screen.findByRole('region', { name: 'Shopping plan entries' });
    const loadsBeforeSwap = listGets;
    expect(screen.queryByText('This is a different product with the same name.')).not.toBeInTheDocument();
    await pickFromSheet('664 Photo Group', 'Beta Beans');
    await waitFor(() => expect(within(table).getByText(TRIP_BUY_SWAP_ERROR)).toBeInTheDocument());
    expect(within(table).getByText('Alpha Beans')).toBeInTheDocument();
    expect(listGets).toBe(loadsBeforeSwap);
    expect(screen.queryByText('Unable to change the product on this line.')).not.toBeInTheDocument();
  });

  it('sets aria-busy during swap and clears inline error after a later success', async () => {
    const entry = shoppingListEntry({
      id: 'line-busy',
      itemId: 'busy-a',
      quantity: 1,
      source: 'manual',
      purchasedAt: null,
      group: {
        id: 'g-busy',
        name: '664 Busy Group',
        rule: 'favorite',
        ruleConfirmed: true,
        members: [
          { itemId: 'busy-a', productId: 'p-ba', name: 'Busy Alpha', onHand: 0 },
          { itemId: 'busy-b', productId: 'p-bb', name: 'Busy Beta', onHand: 0 },
        ],
      },
    });
    let attempt = 0;
    let lineItemId = entry.itemId;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list' && method === 'GET') {
        return Promise.resolve(jsonResponse([{ ...entry, itemId: lineItemId }]));
      }
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
      if (url === '/api/shopping-list/items/line-busy/swap' && method === 'POST') {
        attempt += 1;
        if (attempt === 1) {
          return Promise.resolve(jsonResponse({ error: 'swap failed' }, 500));
        }
        expect(init?.body).toBe(JSON.stringify({ itemId: 'busy-b' }));
        lineItemId = 'busy-b';
        return Promise.resolve(jsonResponse({ ...entry, itemId: 'busy-b' }));
      }
      throw new Error(`Unexpected request: ${url} ${method}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    const table = await screen.findByRole('region', { name: 'Shopping plan entries' });
    await pickFromSheet('664 Busy Group', 'Busy Beta');
    await waitFor(() => expect(within(table).getByText(TRIP_BUY_SWAP_ERROR)).toBeInTheDocument());
    await pickFromSheet('664 Busy Group', 'Busy Beta');
    await waitFor(() => expect(screen.queryByText(TRIP_BUY_SWAP_ERROR)).not.toBeInTheDocument());
    await waitFor(() => expect(within(table).getByText('Busy Beta')).toBeInTheDocument());
  });

  it('clears a stale swap error before refresh when a later swap succeeds', async () => {
    const entry = shoppingListEntry({
      id: 'line-stale-error',
      itemId: 'se-a',
      quantity: 1,
      source: 'manual',
      purchasedAt: null,
      group: {
        id: 'g-se',
        name: '664 Stale Error',
        rule: 'favorite',
        ruleConfirmed: true,
        members: [
          { itemId: 'se-a', productId: 'p-sea', name: 'Stale Alpha', onHand: 0 },
          { itemId: 'se-b', productId: 'p-seb', name: 'Stale Beta', onHand: 0 },
        ],
      },
    });
    let attempt = 0;
    let refreshShouldFail = false;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list' && method === 'GET') {
        if (refreshShouldFail) return Promise.reject(new Error('refresh failed'));
        return Promise.resolve(jsonResponse([{ ...entry, itemId: attempt >= 2 ? 'se-b' : entry.itemId }]));
      }
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
      if (url === '/api/shopping-list/items/line-stale-error/swap' && method === 'POST') {
        attempt += 1;
        if (attempt === 1) {
          return Promise.resolve(jsonResponse({ error: 'swap failed' }, 500));
        }
        refreshShouldFail = true;
        return Promise.resolve(jsonResponse({ ...entry, itemId: 'se-b' }));
      }
      throw new Error(`Unexpected request: ${url} ${method}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    await screen.findByRole('region', { name: 'Shopping plan entries' });
    await pickFromSheet('664 Stale Error', 'Stale Beta');
    await waitFor(() => expect(screen.getByText(TRIP_BUY_SWAP_ERROR)).toBeInTheDocument());
    await pickFromSheet('664 Stale Error', 'Stale Beta');
    await waitFor(() => expect(screen.queryByText(TRIP_BUY_SWAP_ERROR)).not.toBeInTheDocument());
    expect(screen.getByText('Stale Beta')).toBeInTheDocument();
  });

  it('keeps the new choice when swap succeeds but refresh fails', async () => {
    const entry = shoppingListEntry({
      id: 'line-refresh-fail',
      itemId: 'rf-a',
      quantity: 1,
      source: 'manual',
      purchasedAt: null,
      group: {
        id: 'g-rf',
        name: '664 Refresh Fail',
        rule: 'favorite',
        ruleConfirmed: true,
        members: [
          { itemId: 'rf-a', productId: 'p-rfa', name: 'Refresh Alpha', onHand: 0 },
          { itemId: 'rf-b', productId: 'p-rfb', name: 'Refresh Beta', onHand: 0 },
        ],
      },
    });
    let refreshShouldFail = false;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list' && method === 'GET') {
        if (refreshShouldFail) return Promise.reject(new Error('refresh failed'));
        return Promise.resolve(jsonResponse([entry]));
      }
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
      if (url === '/api/shopping-list/items/line-refresh-fail/swap' && method === 'POST') {
        refreshShouldFail = true;
        return Promise.resolve(jsonResponse({ ...entry, itemId: 'rf-b' }));
      }
      throw new Error(`Unexpected request: ${url} ${method}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    await screen.findByRole('region', { name: 'Shopping plan entries' });
    await pickFromSheet('664 Refresh Fail', 'Refresh Beta');
    await waitFor(() => expect(screen.queryByText(TRIP_BUY_SWAP_ERROR)).not.toBeInTheDocument());
    expect(screen.getByText('Refresh Beta')).toBeInTheDocument();
  });

  it('hides trip-buy picker on unsaved auto-derived grouped lines', async () => {
    const entry = shoppingListEntry({
      id: '',
      itemId: 'auto-a',
      quantity: 1,
      source: 'auto',
      purchasedAt: null,
      group: {
        id: 'auto-group',
        name: '664 Auto',
        rule: 'favorite',
        ruleConfirmed: true,
        members: [
          { itemId: 'auto-a', productId: 'pa', name: 'Auto A', onHand: 0 },
          { itemId: 'auto-b', productId: 'pb', name: 'Auto B', onHand: 0 },
        ],
      },
    });
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/providers' || url === '/api/shopping-list' || url === '/api/inventory') {
        return Promise.resolve(jsonResponse(url.endsWith('inventory') ? [] : url.endsWith('providers') ? [] : [entry]));
      }
      if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
      throw new Error(`Unexpected request: ${url}`);
    }));
    renderPage();
    await screen.findByRole('region', { name: 'Shopping plan entries' });
    expect(screen.queryByRole('group', { name: 'This trip, buy' })).not.toBeInTheDocument();
  });

  it('omits disabled Kroger from the provider row and Kroger send target', async () => {
    const disabledKroger = { id: 'kroger' as const, displayName: 'Kroger', status: 'disabled' as const };
    const entry = shoppingListEntry({ id: 'manual-1', itemId: 'tea', quantity: 2, source: 'manual', purchasedAt: null });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/providers') return Promise.resolve(jsonResponse([disabledKroger]));
      if (url === '/api/shopping-list' && init?.method === undefined) return Promise.resolve(jsonResponse([entry]));
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([inventoryItem('tea', 'Green Tea', null)]));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const filterSpy = vi.spyOn(providerList, 'providerListEntries');
    renderPage();

    await screen.findByRole('region', { name: 'Shopping plan entries' });
    await waitFor(() => expect(screen.queryByLabelText('Loading shopping plan')).not.toBeInTheDocument());
    expect(screen.queryByLabelText('Grocery providers')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to Kroger' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start a new cart' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /online cart/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to your store' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Send to /i })).not.toBeInTheDocument();
    expect(
      filterSpy.mock.calls.some((args) => args[0].some((row) => providerList.isKrogerProviderDisabled(row))),
    ).toBe(true);
    filterSpy.mockRestore();
  });

  it('remounts provision quantity input when server quantity changes after Update the list', async () => {
    let quantity = 2;
    const entry = (): ShoppingListEntry => shoppingListEntry({
      id: 'manual-1',
      itemId: 'tea',
      quantity,
      source: 'manual',
      purchasedAt: null,
    });
    const krogerProvider = [{
      id: 'kroger',
      displayName: 'Kroger',
      capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
      connectionState: 'connected',
      credentialsConfigured: true,
    }];
    let adjustmentBody: string | undefined;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/session') {
        return Promise.resolve(jsonResponse({
          user: { id: 'user-1', email: 'admin@testhousehold.test', name: 'Admin' },
          kind: 'account',
          memberships: [{ householdId: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
          households: [{ id: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
          activeHouseholdId: 'hh-1',
          operator: false,
        }));
      }
      if (url === '/api/providers') return Promise.resolve(jsonResponse(krogerProvider));
      if (url.startsWith('/api/shopping-list') && method === 'GET') return Promise.resolve(jsonResponse([entry()]));
      if (url === '/api/shopping-list/fill' && method === 'POST') {
        quantity = 3;
        return Promise.resolve(jsonResponse([entry()]));
      }
      if (url === '/api/inventory') {
        return Promise.resolve(jsonResponse([inventoryItem('tea', 'Green Tea', null)]));
      }
      if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
      if (url === '/api/shopping-list/items/manual-1/adjustment?provider=kroger' && method === 'PUT') {
        adjustmentBody = init?.body as string;
        return Promise.resolve(jsonResponse({ adjustment: JSON.parse(adjustmentBody).adjustment }));
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    resetStage1Client();
    await getSession();
    renderPage();

    const input = await screen.findByRole('textbox', { name: 'Amount for Green Tea' });
    expect(input).toHaveValue('2');

    fireEvent.click(screen.getByRole('button', { name: 'Update the list' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Amount for Green Tea' })).toHaveValue('3'));

    fireEvent.blur(screen.getByRole('textbox', { name: 'Amount for Green Tea' }));
    await waitFor(() => expect(adjustmentBody).toBe(JSON.stringify({ adjustment: 3 })));
    expect(adjustmentBody).not.toBe(JSON.stringify({ adjustment: 2 }));
  });

  describe('in-place refresh', () => {
    const setup = () => {
      const pending: Array<(quantity: number) => void> = [];
      const entryWith = (quantity: number) => shoppingListEntry({
        id: 'manual-1', itemId: 'tea', quantity, source: 'manual', purchasedAt: null,
      });
      const provider = [{
        id: 'kroger',
        displayName: 'Kroger',
        capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
        connectionState: 'connected',
        credentialsConfigured: true,
      }];
      let holdLists = false;
      vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/auth/session') {
          return Promise.resolve(jsonResponse({
            user: { id: 'user-1', email: 'admin@testhousehold.test', name: 'Admin' },
            kind: 'account',
            memberships: [{ householdId: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
            households: [{ id: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
            activeHouseholdId: 'hh-1',
            operator: false,
          }));
        }
        if (url === '/api/providers') return Promise.resolve(jsonResponse(provider));
        if (url === '/api/shopping-list/bought') return Promise.resolve(jsonResponse({ items: [] }));
        if (url.startsWith('/api/shopping-list') && method === 'GET') {
          if (url.includes('status=1')) return Promise.resolve(jsonResponse([entryWith(2)]));
          if (!holdLists) return Promise.resolve(jsonResponse([entryWith(2)]));
          return new Promise<Response>((resolve) => {
            pending.push((quantity) => resolve(jsonResponse([entryWith(quantity)])));
          });
        }
        if (url === '/api/inventory') return Promise.resolve(jsonResponse([inventoryItem('tea', 'Green Tea', null)]));
        if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
        throw new Error(`Unexpected request: ${method} ${url}`);
      }));
      return { pending, hold: () => { holdLists = true; } };
    };

    it('keeps the table and amount input mounted while a later load runs', async () => {
      const { pending, hold } = setup();
      resetStage1Client();
      await getSession();
      renderPage();
      const input = await screen.findByRole('textbox', { name: 'Amount for Green Tea' });

      hold();
      window.dispatchEvent(new Event('stockbot:item-changed'));
      await waitFor(() => expect(pending).toHaveLength(1));

      expect(screen.queryByText('Loading shopping plan')).toBeNull();
      expect(screen.getByRole('textbox', { name: 'Amount for Green Tea' })).toBe(input);
      expect(screen.getByRole('button', { name: 'Update the list' })).toBeEnabled();
      pending[0]?.(2);
    });

    it('ignores an older response that finishes after a newer one', async () => {
      const { pending, hold } = setup();
      resetStage1Client();
      await getSession();
      renderPage();
      await screen.findByRole('textbox', { name: 'Amount for Green Tea' });

      hold();
      window.dispatchEvent(new Event('stockbot:item-changed'));
      await waitFor(() => expect(pending).toHaveLength(1));
      window.dispatchEvent(new Event('stockbot:item-changed'));
      await waitFor(() => expect(pending).toHaveLength(2));

      pending[1]?.(5);
      await waitFor(() => expect(screen.getByRole('textbox', { name: 'Amount for Green Tea' })).toHaveValue('5'));
      pending[0]?.(2);
      await act(async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); });
      expect(screen.getByRole('textbox', { name: 'Amount for Green Tea' })).toHaveValue('5');
    });
  });

  it('keeps the Skipped this trip toggle at least 44px tall', async () => {
    const statusBody = {
      cursor: 'c1',
      listStale: false,
      items: [],
      offList: [{
        id: 'item:tea',
        itemId: 'tea',
        name: 'Green Tea',
        offListReason: OFF_LIST_REASON_ZERO_FOR_TRIP,
        sent: 0,
        storeId: null,
        canSendToCart: false,
        needsAttention: null,
        zeroForTrip: { entryId: 'line-1', providerId: 'kroger', actorUserId: null, actorDisplayName: null, setAt: null },
      }],
      stores: [],
      attentionGroups: [],
      storeDisabled: null,
      lastTripEndedAt: null,
      lastTripEndedBy: null, cart: {},
    };
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/providers') {
        return Promise.resolve(jsonResponse([{
          id: 'kroger',
          displayName: 'Kroger',
          capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
          connectionState: 'connected',
          credentialsConfigured: true,
        }]));
      }
      if (url.startsWith('/api/shopping-list')) {
        if (url.includes('status=1')) return Promise.resolve(jsonResponse(statusBody));
        return Promise.resolve(jsonResponse([]));
      }
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([]));
      if (url === '/api/restock' || url === '/api/groups') return Promise.resolve(jsonResponse([]));
      throw new Error(`Unexpected request: ${url}`);
    }));
    renderPage();
    const toggle = await screen.findByRole('button', { name: /Skipped this trip/ });
    expect(toggle).toHaveAttribute('data-ui', 'shopping-not-on-list-toggle');
  });

  it('shows group nudge copy and uses setGroupTarget for a grouped line', async () => {
    const entry = shoppingListEntry({
      id: 'line-group-1',
      itemId: 'item-a',
      quantity: 2,
      source: 'manual',
      purchasedAt: null,
      provider: 'kroger',
      group: {
        id: 'grp-snacks',
        name: 'Synth Snacks',
        rule: 'favorite',
        ruleConfirmed: true,
        members: [
          { itemId: 'item-a', productId: 'p-a', name: 'Cracker A', onHand: 0 },
        ],
      },
    });
    const restockBody = {
      household: { kind: 'months', value: 2 },
      householdLabel: '2 months',
      appliesTo: 1,
      itemCount: 1,
      items: [{
        itemId: 'item-a',
        productId: 'p-a',
        name: 'Cracker A',
        unit: 'boxes',
        target: { kind: 'amount', value: 2 },
        level: 'low',
        sourceLabel: 'item',
        valueLabel: '2',
        rowSource: 'item',
        chain: [],
        categories: [],
        setLabel: '2 boxes',
      }],
      categories: [],
      notRestocked: 0,
      suggestionCount: 0,
    };
    let groupTargetBody: string | undefined;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') {
        return Promise.resolve(jsonResponse([{
          id: 'kroger',
          displayName: 'Kroger',
          capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
          connectionState: 'connected',
          credentialsConfigured: true,
        }]));
      }
      if (url.startsWith('/api/shopping-list') && method === 'GET' && !url.includes('status=1')) {
        return Promise.resolve(jsonResponse([entry]));
      }
      if (url.includes('status=1')) return Promise.resolve(jsonResponse({
        cursor: 'c1', listStale: false, items: [], offList: [], stores: [], attentionGroups: [], storeDisabled: null, lastTripEndedAt: null, lastTripEndedBy: null, cart: {},
      }));
      if (url === '/api/inventory') {
        return Promise.resolve(jsonResponse([inventoryItem('item-a', 'Cracker A', null)]));
      }
      if (url === '/api/restock') return Promise.resolve(jsonResponse(restockBody));
      if (url === '/api/groups') {
        return Promise.resolve(jsonResponse([{
          id: 'grp-snacks',
          name: 'Synth Snacks',
          rule: 'favorite',
          ruleConfirmed: true,
          members: entry.group!.members,
          runningLow: false,
          target: { kind: 'months', value: 6, unit: 'months', status: 'ok', blockers: [] },
          amountAvailable: false,
          amountUnit: null,
          amountBlockers: [],
          defaultKind: 'months',
          defaultMonths: 3,
          version: 'v1',
        }]));
      }
      if (url === '/api/shopping-list/items/line-group-1/adjustment?provider=kroger' && method === 'PUT') {
        return Promise.resolve(jsonResponse({ adjustment: 0 }));
      }
      if (url === '/api/groups/grp-snacks/target' && method === 'PUT') {
        groupTargetBody = init?.body as string;
        return Promise.resolve(jsonResponse({
          id: 'grp-snacks',
          name: 'Synth Snacks',
          rule: 'favorite',
          ruleConfirmed: true,
          members: entry.group!.members,
          runningLow: false,
          target: { kind: 'dont_restock', value: 0, unit: null, status: 'ok', blockers: [] },
          amountAvailable: false,
          amountUnit: null,
          amountBlockers: [],
          defaultKind: 'months',
          defaultMonths: 3,
          version: 'v1',
        }));
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    expect(await screen.findByRole('button', { name: 'Actions for Cracker A' })).toBeInTheDocument();
    const amount = screen.getByRole('textbox', { name: 'Amount for Cracker A' });
    fireEvent.change(amount, { target: { value: '0' } });
    fireEvent.blur(amount);
    await waitFor(() => expect(screen.getByText("Don't want the Synth Snacks group back next trip?")).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: "Don't restock the Synth Snacks group" }));
    await waitFor(() => expect(groupTargetBody).toBe(JSON.stringify({ dontRestock: true, expectedVersion: 'v1' })));
  });

  it('focuses the off-list amount field from the status row', async () => {
    const statusBody = {
      cursor: 'c1',
      listStale: false,
      items: [],
      offList: [{
        id: 'item:tea',
        itemId: 'tea',
        name: 'Green Tea',
        offListReason: OFF_LIST_REASON_ZERO_FOR_TRIP,
        sent: 0,
        storeId: null,
        canSendToCart: false,
        needsAttention: null,
        zeroForTrip: { entryId: 'line-off', providerId: 'kroger', actorUserId: null, actorDisplayName: null, setAt: null },
      }],
      stores: [],
      attentionGroups: [],
      storeDisabled: null,
      lastTripEndedAt: null,
      lastTripEndedBy: null, cart: {},
    };
    const restockBody = {
      household: { kind: 'months', value: 2 },
      householdLabel: '2 months',
      appliesTo: 1,
      itemCount: 1,
      items: [{
        itemId: 'tea', productId: 'p1', name: 'Green Tea', unit: 'boxes', target: { kind: 'amount', value: 2 },
        level: 'low', sourceLabel: '', valueLabel: '2', rowSource: '', chain: [], categories: [], setLabel: '2 boxes',
      }],
      categories: [],
      notRestocked: 0,
      suggestionCount: 0,
    };
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') {
        return Promise.resolve(jsonResponse([{
          id: 'kroger',
          displayName: 'Kroger',
          capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
          connectionState: 'connected',
          credentialsConfigured: true,
        }]));
      }
      if (url.startsWith('/api/shopping-list') && method === 'GET') {
        if (url.includes('status=1')) return Promise.resolve(jsonResponse(statusBody));
        return Promise.resolve(jsonResponse([]));
      }
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([inventoryItem('tea', 'Green Tea', null)]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(restockBody));
      if (url === '/api/groups') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list/items/line-off/adjustment?provider=kroger' && method === 'PUT') {
        return Promise.resolve(jsonResponse({ adjustment: 2 }));
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Skipped this trip/ }));
    const status = screen.getByRole('region', { name: 'Skipped this trip' });
    const input = await within(status).findByRole('textbox', { name: 'Amount for Green Tea' });
    expect(input).toHaveAttribute('id', 'change-amount-line-off');
    fireEvent.change(input, { target: { value: '2' } });
    fireEvent.blur(input);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/shopping-list/items/line-off/adjustment?provider=kroger',
      expect.objectContaining({ method: 'PUT' }),
    ));
  });

  it('does not list a zero inline row again under Skipped this trip', async () => {
    const entry = shoppingListEntry({
      id: 'line-dedup',
      itemId: 'tea',
      quantity: 0,
      adjustment: 0,
      source: 'manual',
      purchasedAt: null,
      provider: 'kroger',
    });
    const restockBody = {
      household: { kind: 'months', value: 2 },
      householdLabel: '2 months',
      appliesTo: 1,
      itemCount: 1,
      items: [{
        itemId: 'tea', productId: 'p1', name: 'Green Tea', unit: 'boxes', target: { kind: 'amount', value: 2 },
        level: 'low', sourceLabel: '', valueLabel: '2', rowSource: '', chain: [], categories: [], setLabel: '2 boxes',
      }],
      categories: [],
      notRestocked: 0,
      suggestionCount: 0,
    };
  const statusBody = {
      cursor: 'c1',
      listStale: false,
      items: [],
      offList: [{
        id: 'item:tea',
        itemId: 'tea',
        name: 'Green Tea',
        offListReason: OFF_LIST_REASON_ZERO_FOR_TRIP,
        sent: 0,
        storeId: null,
        canSendToCart: false,
        needsAttention: null,
        zeroForTrip: { entryId: 'line-dedup', providerId: 'kroger', actorUserId: null, actorDisplayName: null, setAt: null },
      }],
      stores: [],
      attentionGroups: [],
      storeDisabled: null,
      lastTripEndedAt: null,
      lastTripEndedBy: null, cart: {},
    };
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/providers') {
        return Promise.resolve(jsonResponse([{
          id: 'kroger',
          displayName: 'Kroger',
          capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
          connectionState: 'connected',
          credentialsConfigured: true,
        }]));
      }
      if (url.includes('status=1')) return Promise.resolve(jsonResponse(statusBody));
      if (url.startsWith('/api/shopping-list') && !url.includes('/items/')) {
        return Promise.resolve(jsonResponse([entry]));
      }
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([inventoryItem('tea', 'Green Tea', null)]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(restockBody));
      if (url === '/api/groups') return Promise.resolve(jsonResponse([]));
      throw new Error(`Unexpected request: ${url}`);
    }));
    renderPage();
    await screen.findByText('Skipped for this trip. It comes back next trip.');
    expect(screen.queryByRole('region', { name: 'Skipped this trip' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('group', { name: 'Green Tea' })).toHaveLength(1);
  });

  it('disables the nudge offline with the approved offline sentence', async () => {
    const entry = shoppingListEntry({ id: 'manual-1', itemId: 'tea', quantity: 2, source: 'manual', purchasedAt: null, provider: 'kroger' });
    const restockBody = {
      household: { kind: 'months', value: 2 },
      householdLabel: '2 months',
      appliesTo: 1,
      itemCount: 1,
      items: [{
        itemId: 'tea', productId: 'p1', name: 'Green Tea', unit: 'boxes', target: { kind: 'amount', value: 2 },
        level: 'low', sourceLabel: '', valueLabel: '2', rowSource: '', chain: [], categories: [], setLabel: '2 boxes',
      }],
      categories: [],
      notRestocked: 0,
      suggestionCount: 0,
    };
    let dontRestockPosts = 0;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') {
        return Promise.resolve(jsonResponse([{
          id: 'kroger',
          displayName: 'Kroger',
          capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
          connectionState: 'connected',
          credentialsConfigured: true,
        }]));
      }
      if (url.startsWith('/api/shopping-list') && method === 'GET') {
        if (url.includes('status=1')) {
          return Promise.resolve(jsonResponse({ cursor: 'c1', listStale: false, items: [], offList: [], stores: [], attentionGroups: [], storeDisabled: null, lastTripEndedAt: null, lastTripEndedBy: null, cart: {} }));
        }
        return Promise.resolve(jsonResponse([{ ...entry, adjustment: 0 }]));
      }
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([inventoryItem('tea', 'Green Tea', null)]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(restockBody));
      if (url === '/api/restock/items/tea/dont-restock' && method === 'POST') {
        dontRestockPosts += 1;
        return Promise.resolve(jsonResponse({ title: 'Green Tea', detail: '', previous: { kind: 'amount', value: 2 } }));
      }
      if (url === '/api/groups') return Promise.resolve(jsonResponse([]));
      throw new Error(`Unexpected request: ${method} ${url}`);
    }));
    renderPage();
    await screen.findByRole('button', { name: "Don't restock Green Tea" });
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    fireEvent(window, new Event('offline'));
    await screen.findByText("Couldn't reach the server. Try again.");
    const nudge = screen.getByRole('button', { name: "Don't restock Green Tea" });
    expect(nudge).toBeDisabled();
    fireEvent.click(nudge);
    expect(dontRestockPosts).toBe(0);
  });

  it('reconnects the event stream when the household changes', async () => {
    class FakeEventSource {
      static instances: FakeEventSource[] = [];
      closed = false;
      readonly url: string;
      constructor(url: string) {
        this.url = url;
        FakeEventSource.instances.push(this);
      }
      addEventListener() {}
      close() {
        this.closed = true;
      }
    }
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    resetStage1Client();
    let loads = 0;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/auth/session') {
        return Promise.resolve(jsonResponse({
          user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
          kind: 'account',
          memberships: [{ householdId: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
          households: [{ id: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
          activeHouseholdId: 'hh-1',
          operator: false,
        }));
      }
      if (url === '/api/shopping-list') {
        loads += 1;
        return Promise.resolve(jsonResponse([]));
      }
      if (url === '/api/providers' || url === '/api/inventory' || url === '/api/restock') {
        return Promise.resolve(jsonResponse([]));
      }
      throw new Error(`Unexpected request: ${url}`);
    }));
    await getSession();
    renderPage();
    await waitFor(() => expect(loads).toBeGreaterThan(0));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const first = FakeEventSource.instances[0];
    const before = loads;
    window.dispatchEvent(new Event(HOUSEHOLD_SWITCH_EVENT));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(first?.closed).toBe(true);
    expect(FakeEventSource.instances[1]?.url).toBe('/api/events');
    await waitFor(() => expect(loads).toBeGreaterThan(before));
  });

  it('shows ask-admin connect notice for ?kroger=not_allowed and clears the param', async () => {
    const storesBody = {
      stores: [{ id: 'st-1', name: "Smith's", linkedProvider: 'kroger' }],
      defaultStoreId: 'st-1',
      lookupsEnabled: true,
      canConnect: false,
    };
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/stores') return Promise.resolve(jsonResponse(storesBody));
      if (url.startsWith('/api/shopping-list') && init?.method === undefined) return Promise.resolve(jsonResponse([]));
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <>
        <ToastHost />
        <MemoryRouter initialEntries={['/shopping?kroger=not_allowed']}>
          <ShoppingListPage />
        </MemoryRouter>
      </>,
    );
    expect(await screen.findByText(krogerAppCopy.askAdminConnectFallback)).toBeInTheDocument();
  });

  it('hides Connect for members when stores report canConnect false', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/providers') {
        return Promise.resolve(jsonResponse([{
          id: 'kroger',
          displayName: 'Kroger',
          capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
          connectionState: 'disconnected',
          credentialsConfigured: true,
        }]));
      }
      if (url === '/api/stores') {
        return Promise.resolve(jsonResponse({
          stores: [{ id: 'st-1', name: 'Kroger', linkedProvider: 'kroger' }],
          defaultStoreId: 'st-1',
          lookupsEnabled: true,
          canConnect: false,
        }));
      }
      if (url.startsWith('/api/shopping-list') && init?.method === undefined) return Promise.resolve(jsonResponse([]));
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    expect(await screen.findByText(krogerAppCopy.askAdminConnect.replaceAll('{store}', 'Kroger'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
  });

  it('shows the skipped-trip nudge for a member when canConnect is false', async () => {
    const entry = shoppingListEntry({
      id: 'line-member-skip',
      itemId: 'tea',
      quantity: 0,
      adjustment: 0,
      source: 'manual',
      purchasedAt: null,
      provider: 'kroger',
    });
    const restockBody = {
      household: { kind: 'months', value: 2 },
      householdLabel: '2 months',
      appliesTo: 1,
      itemCount: 1,
      items: [{
        itemId: 'tea', productId: 'p1', name: 'Green Tea', unit: 'boxes', target: { kind: 'amount', value: 2 },
        level: 'low', sourceLabel: '', valueLabel: '2', rowSource: '', chain: [], categories: [], setLabel: '2 boxes',
      }],
      categories: [],
      notRestocked: 0,
      suggestionCount: 0,
    };
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') {
        return Promise.resolve(jsonResponse([{
          id: 'kroger',
          displayName: 'Kroger',
          capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
          connectionState: 'disconnected',
          credentialsConfigured: true,
        }]));
      }
      if (url === '/api/stores') {
        return Promise.resolve(jsonResponse({
          stores: [{ id: 'st-1', name: 'Kroger', linkedProvider: 'kroger' }],
          defaultStoreId: 'st-1',
          lookupsEnabled: true,
          canConnect: false,
        }));
      }
      if (url.includes('status=1')) {
        return Promise.resolve(jsonResponse({
          cursor: 'c1', listStale: false, items: [], offList: [], stores: [], attentionGroups: [], storeDisabled: null, lastTripEndedAt: null, lastTripEndedBy: null, cart: {},
        }));
      }
      if (url.startsWith('/api/shopping-list') && method === 'GET') return Promise.resolve(jsonResponse([entry]));
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([inventoryItem('tea', 'Green Tea', null)]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(restockBody));
      if (url === '/api/groups') return Promise.resolve(jsonResponse([]));
      throw new Error(`Unexpected request: ${method} ${url}`);
    }));
    renderPage();
    expect(await screen.findByText(krogerAppCopy.askAdminConnect.replaceAll('{store}', 'Kroger'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
    expect(screen.getByText('Skipped for this trip. It comes back next trip.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Don't restock Green Tea" })).toBeInTheDocument();
  });

  const krogerConnection = (connectionState: 'disconnected' | 'reauth_required') => ({
    id: 'kroger',
    displayName: 'Kroger',
    capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
    connectionState,
    credentialsConfigured: true,
  });

  const storesBody = (canConnect: boolean) => ({
    stores: [{ id: 'st-1', name: 'Kroger', linkedProvider: 'kroger' }],
    defaultStoreId: 'st-1',
    lookupsEnabled: true,
    canConnect,
  });

  const installStoresFailureFetch = (
    stores: (call: number) => Promise<Response>,
    connectionState: 'disconnected' | 'reauth_required',
  ) => {
    let storeCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') return Promise.resolve(jsonResponse([krogerConnection(connectionState)]));
      if (url === '/api/stores') {
        storeCalls += 1;
        return stores(storeCalls);
      }
      if (url.startsWith('/api/shopping-list') && method === 'GET') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list/fill' && method === 'POST') return Promise.resolve(jsonResponse([]));
      if (url === '/api/inventory') return Promise.resolve(jsonResponse([]));
      if (url === '/api/restock') return Promise.resolve(jsonResponse(null, 404));
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return { storeCalls: () => storeCalls };
  };

  const expectConnectControl = async (name: 'Connect' | 'Reconnect') => {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update the list' })).toBeEnabled());
    expect(screen.getByRole('button', { name })).toBeInTheDocument();
    expect(screen.queryByText(krogerAppCopy.askAdminConnect.replaceAll('{store}', 'Kroger'))).not.toBeInTheDocument();
    expect(screen.queryByText(krogerAppCopy.askAdminConnectFallback)).not.toBeInTheDocument();
  };

  const refreshList = async (storeCalls: () => number, before: number) => {
    fireEvent.click(screen.getByRole('button', { name: 'Update the list' }));
    await waitFor(() => expect(storeCalls()).toBeGreaterThan(before));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update the list' })).toBeEnabled());
  };

  it('keeps Connect when listStores returns 500 on first load', async () => {
    const calls = installStoresFailureFetch(
      () => Promise.resolve(jsonResponse({ error: 'unavailable' }, 500)),
      'disconnected',
    );
    renderPage();
    await waitFor(() => expect(calls.storeCalls()).toBe(1));
    await expectConnectControl('Connect');
  });

  it('keeps Reconnect when listStores rejects on first load', async () => {
    const calls = installStoresFailureFetch(
      () => Promise.reject(new Error('network')),
      'reauth_required',
    );
    renderPage();
    await waitFor(() => expect(calls.storeCalls()).toBe(1));
    await expectConnectControl('Reconnect');
  });

  it('keeps Connect when a later refresh gets a 500 from listStores', async () => {
    const calls = installStoresFailureFetch(
      (call) => Promise.resolve(call === 1
        ? jsonResponse(storesBody(true))
        : jsonResponse({ error: 'unavailable' }, 500)),
      'disconnected',
    );
    renderPage();
    await waitFor(() => expect(calls.storeCalls()).toBe(1));
    await expectConnectControl('Connect');
    await refreshList(calls.storeCalls, 1);
    await expectConnectControl('Connect');
  });

  it('keeps Reconnect when a later refresh rejects listStores', async () => {
    const calls = installStoresFailureFetch(
      (call) => (call === 1
        ? Promise.resolve(jsonResponse(storesBody(true)))
        : Promise.reject(new Error('network'))),
      'reauth_required',
    );
    renderPage();
    await waitFor(() => expect(calls.storeCalls()).toBe(1));
    await expectConnectControl('Reconnect');
    await refreshList(calls.storeCalls, 1);
    await expectConnectControl('Reconnect');
  });

  it('keeps the ask-admin line for a member when a later listStores call fails', async () => {
    const calls = installStoresFailureFetch(
      (call) => (call === 1
        ? Promise.resolve(jsonResponse(storesBody(false)))
        : Promise.resolve(jsonResponse({ error: 'unavailable' }, 500))),
      'disconnected',
    );
    renderPage();
    await waitFor(() => expect(calls.storeCalls()).toBe(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update the list' })).toBeEnabled());
    expect(screen.getByText(krogerAppCopy.askAdminConnect.replaceAll('{store}', 'Kroger'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
    await refreshList(calls.storeCalls, 1);
    expect(screen.getByText(krogerAppCopy.askAdminConnect.replaceAll('{store}', 'Kroger'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
  });

  it('shows each product\'s own target when changing targets from the shopping list', async () => {
    const targets: Record<'alpha' | 'beta', { kind: 'months'; value: number }> = {
      alpha: { kind: 'months', value: 7 },
      beta: { kind: 'months', value: 2 },
    };
    const restockItems = () => ([
      {
        itemId: 'alpha',
        productId: 'product-alpha',
        name: 'Synth list A',
        unit: 'boxes',
        target: targets.alpha,
        level: 'item',
        sourceLabel: 'Set for this item',
        valueLabel: `${targets.alpha.value} months`,
        rowSource: `${targets.alpha.value} months`,
        chain: [],
        categories: [],
        setLabel: 'Change',
      },
      {
        itemId: 'beta',
        productId: 'product-beta',
        name: 'Synth list B',
        unit: 'boxes',
        target: targets.beta,
        level: 'item',
        sourceLabel: 'Set for this item',
        valueLabel: `${targets.beta.value} months`,
        rowSource: `${targets.beta.value} months`,
        chain: [],
        categories: [],
        setLabel: 'Change',
      },
    ]);
    const entries: ShoppingListEntry[] = [
      shoppingListEntry({ id: 'e-alpha', itemId: 'alpha', quantity: 1, source: 'manual', purchasedAt: null }),
      shoppingListEntry({ id: 'e-beta', itemId: 'beta', quantity: 1, source: 'manual', purchasedAt: null }),
    ];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
      if (url === '/api/shopping-list' && method === 'GET') return Promise.resolve(jsonResponse(entries));
      if (url === '/api/inventory') {
        return Promise.resolve(jsonResponse([
          inventoryItem('alpha', 'Synth list A', 7),
          inventoryItem('beta', 'Synth list B', 2),
        ]));
      }
      if (url === '/api/restock') {
        return Promise.resolve(jsonResponse({
          household: { kind: 'months', value: 3 },
          householdLabel: '3 months',
          appliesTo: 2,
          itemCount: 2,
          items: restockItems(),
          categories: [],
          notRestocked: 0,
          suggestionCount: 0,
        }));
      }
      if (url === '/api/restock/items/alpha' && method === 'PUT') {
        targets.alpha = JSON.parse(String(init?.body)) as { kind: 'months'; value: number };
        return Promise.resolve(jsonResponse({}));
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();
    const table = await screen.findByRole('region', { name: 'Shopping plan entries' });
    expect(await within(table).findByText('Synth list A')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Synth list A' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Change target…' }));
    const first = await screen.findByRole('dialog', { name: 'Restock target' });
    expect(within(first).getByLabelText('Months')).toHaveValue('7');
    fireEvent.click(within(first).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Synth list B' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Change target…' }));
    const second = await screen.findByRole('dialog', { name: 'Restock target' });
    expect(within(second).getByLabelText('Months')).toHaveValue('2');
  });
});
