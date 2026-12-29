import { fireEvent, render, screen } from '@testing-library/react';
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

const store = (id: string, name: string, position: number, linkedProvider: string | null = null) => ({
  id, name, kind: 'in_person', position, linkedProvider, locationId: null, locationChain: null, cartUrl: null, check: null,
});

const line = (id: string, itemId: string, storeIds?: string[]): ShoppingListEntry => ({
  ...shoppingListEntry({ id, itemId, quantity: 1, source: 'manual', purchasedAt: null }),
  sent: 0,
  ...(storeIds ? { storeIds } : {}),
});

const kroger = [{
  id: 'kroger',
  displayName: 'Kroger',
  capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
  connectionState: 'connected',
  credentialsConfigured: true,
}];

const setup = (linkedId: string | null) => {
  const rows: ShoppingListEntry[] = [
    line('b', 'rice', ['costco']),
    line('c', 'tea'),
    line('d', 'peas'),
  ];
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/providers') return Promise.resolve(json(kroger));
    if (url === '/api/stores') {
      return Promise.resolve(json({
        stores: [
          store('smiths', "Smith's", 0, linkedId === 'smiths' ? 'kroger' : null),
          store('costco', 'Costco', 1),
        ],
        defaultStoreId: null, lookupsEnabled: false, canConnect: true,
      }));
    }
    if (url.includes('status=1')) return Promise.resolve(new Response('{}', { status: 404 }));
    if (url.startsWith('/api/shopping-list')) return Promise.resolve(json(rows));
    if (url === '/api/inventory') {
      return Promise.resolve(json([inventoryItem('rice', 'Brown Rice'), inventoryItem('tea', 'Green Tea'), inventoryItem('peas', 'Green Peas')]));
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  }));
  render(
    <MemoryRouter>
      <ShoppingListPage />
    </MemoryRouter>,
  );
};

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: /prefers-reduced-motion/.test(query), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }) as unknown as MediaQueryList);
});

describe('Shopping list with a store linked to the Kroger cart', () => {
  it('names the linked store on Send and says untagged lines go too', async () => {
    setup('smiths');
    expect(await screen.findByRole('button', { name: "Send to Smith's" })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send to Kroger' })).toBeNull();
    expect(screen.getByRole('button', { name: "Smith's 0 · plus 2 with no store yet" })).toBeTruthy();
    expect(screen.getByText("Sends these items to your Smith's cart.")).toBeTruthy();
  });

  it('counts the lines Send will include on the linked chip, skipping other stores', async () => {
    setup('smiths');
    await screen.findByRole('button', { name: "Send to Smith's" });
    fireEvent.click(screen.getByRole('button', { name: "Smith's 0 · plus 2 with no store yet" }));
    expect(screen.getByText('2 lines to send')).toBeTruthy();
  });

  it('shows the cart controls on All and the linked chip, not on another store', async () => {
    setup('smiths');
    await screen.findByRole('button', { name: "Send to Smith's" });
    fireEvent.click(screen.getByRole('button', { name: 'Costco 1' }));
    expect(screen.queryByRole('button', { name: "Send to Smith's" })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: "Smith's 0 · plus 2 with no store yet" }));
    expect(screen.getByRole('button', { name: "Send to Smith's" })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All 3' }));
    expect(screen.getByRole('button', { name: "Send to Smith's" })).toBeTruthy();
  });

  it('keeps today\'s wording when no store is linked', async () => {
    setup(null);
    expect(await screen.findByRole('button', { name: 'Send to Kroger' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Costco 1' }));
    expect(screen.getByRole('button', { name: 'Send to Kroger' })).toBeTruthy();
    expect(screen.getByRole('button', { name: "Smith's 0" })).toBeTruthy();
  });
});
