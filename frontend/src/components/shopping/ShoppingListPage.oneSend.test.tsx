import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastHost } from '@stockbot/ui/primitives';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartState, InventoryItem, ShoppingListEntry } from '@stockbot/shared/types';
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

const kroger = {
  id: 'kroger',
  displayName: 'Kroger',
  capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
  connectionState: 'connected',
  credentialsConfigured: true,
};

const line = (id: string, itemId: string, quantity: number, sent: number): ShoppingListEntry => ({
  ...shoppingListEntry({ id, itemId, quantity, source: 'manual', purchasedAt: null }),
  sent,
});

const status = (cart: CartState) => ({
  cursor: 'c1', listStale: false, items: [], offList: [], stores: [], attentionGroups: [],
  storeDisabled: null, lastTripEndedAt: null, lastTripEndedBy: null, cart: { kroger: cart },
});

const setup = (entries: ShoppingListEntry[], cart: CartState, exportReport: Record<string, unknown> = { exported: 1 }) => {
  const exportBodies: unknown[] = [];
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/providers') return Promise.resolve(json([kroger]));
    if (url === '/api/shopping-list/export') {
      exportBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return Promise.resolve(json(exportReport));
    }
    if (url.includes('status=1')) return Promise.resolve(json(status(cart)));
    if (url.startsWith('/api/shopping-list') && init?.method === undefined) return Promise.resolve(json(entries));
    if (url === '/api/inventory') {
      return Promise.resolve(json([inventoryItem('tea', 'Green Tea'), inventoryItem('rice', 'Brown Rice')]));
    }
    if (url === '/api/shopping-list/deals') return Promise.resolve(json({}));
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
  return { exportBodies, fetchMock };
};

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: /prefers-reduced-motion/.test(query), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }) as unknown as MediaQueryList);
});

afterEach(() => {
  window.localStorage.clear();
});

describe('Shopping list: one list, one send', () => {
  it('says a send starts a new Kroger cart when the cart is new', async () => {
    setup([line('a', 'tea', 2, 0)], { state: 'new', sentLines: 0 });
    expect(await screen.findByText('Starts a new Kroger cart')).toBeInTheDocument();
    expect(screen.queryByText('Adds to your open cart')).not.toBeInTheDocument();
  });

  it('says a send adds to the open cart when one is open', async () => {
    setup([line('a', 'tea', 2, 0)], { state: 'open', sentLines: 1, openSince: '2026-03-01T00:00:00Z' });
    expect(await screen.findByText('Adds to your open cart')).toBeInTheDocument();
    expect(screen.queryByText('Starts a new Kroger cart')).not.toBeInTheDocument();
  });

  it('splits lines into To send and In your Kroger cart and shows only the extra for a raised line', async () => {
    setup(
      [line('a', 'tea', 0, 2), line('b', 'rice', 3, 2)],
      { state: 'open', sentLines: 2, openSince: new Date().toISOString() },
    );
    const toSend = await screen.findByRole('region', { name: 'To send' });
    const inCart = screen.getByRole('region', { name: 'In your Kroger cart' });
    expect(within(inCart).getByText('Green Tea')).toBeInTheDocument();
    expect(within(inCart).getByText(/^Sent 2 on /)).toBeInTheDocument();
    expect(within(toSend).queryByText('Green Tea')).not.toBeInTheDocument();
    expect(within(toSend).getByText('Brown Rice')).toBeInTheDocument();
    expect(within(toSend).getByRole('textbox', { name: 'Amount for Brown Rice' })).toHaveValue('3');
  });

  it('has no Start a new cart, no Mark purchased and no check circles', async () => {
    setup([line('a', 'tea', 2, 0)], { state: 'new', sentLines: 0 });
    await screen.findByRole('region', { name: 'To send' });
    expect(screen.queryByRole('button', { name: /Start a new cart/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /purchased/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('offers the whole list again after a top-up send and posts fresh: true', async () => {
    const { exportBodies } = setup(
      [line('a', 'tea', 2, 0)],
      { state: 'open', sentLines: 1 },
      { exported: 1, startedNewCart: false },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Send to Kroger' }));
    expect(await screen.findByText('Added 1 item to your open cart')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Already checked out? Send the whole list' }));
    await waitFor(() => expect(exportBodies).toHaveLength(2));
    expect(exportBodies[0]).not.toHaveProperty('fresh');
    expect(exportBodies[1]).toMatchObject({ fresh: true });
  });

  it('confirms a new cart without the whole-list option', async () => {
    setup([line('a', 'tea', 2, 0)], { state: 'new', sentLines: 0 }, { exported: 2, startedNewCart: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Send to Kroger' }));
    expect(await screen.findByText('Started a new Kroger cart with 2 items')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Already checked out/ })).not.toBeInTheDocument();
  });

  it('keeps Note a sale off the page until the tools menu opens it, and sends dollars as cents', async () => {
    const { fetchMock } = setup([line('a', 'tea', 2, 0)], { state: 'new', sentLines: 0 });
    await screen.findByRole('region', { name: 'To send' });
    expect(screen.queryByLabelText('Brand on sale')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'List tools' }));
    expect(await screen.findByRole('menuitem', { name: 'Update the list' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Kroger account' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Note a sale…' }));
    fireEvent.change(await screen.findByLabelText('Brand on sale'), { target: { value: 'tea' } });
    fireEvent.change(screen.getByLabelText('Sale price'), { target: { value: '8.99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Note sale' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/shopping-list/deals',
      expect.objectContaining({ body: JSON.stringify({ itemId: 'tea', priceCents: 899, label: 'Noted sale' }) }),
    ));
  });

  it('shows the send tip once and remembers dismissing it', async () => {
    setup([line('a', 'tea', 2, 0)], { state: 'new', sentLines: 0 });
    expect(await screen.findByText("Send to Kroger adds the whole list at once. You don't need to tick anything.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByText(/adds the whole list at once/)).not.toBeInTheDocument();
    expect(window.localStorage.getItem('stockbot:shopping-send-tip-dismissed')).toBe('1');
  });
});
