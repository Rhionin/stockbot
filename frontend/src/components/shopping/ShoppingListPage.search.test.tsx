import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastHost } from '@stockbot/ui/primitives';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

const kroger = {
  id: 'kroger',
  displayName: 'Kroger',
  capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
  connectionState: 'connected',
  credentialsConfigured: true,
};

const line = (id: string, itemId: string, quantity: number, sent: number, extra: Partial<ShoppingListEntry> = {}): ShoppingListEntry => ({
  ...shoppingListEntry({ id, itemId, quantity, source: 'manual', purchasedAt: null }),
  sent,
  ...extra,
});

const entries = [
  line('a', 'peas', 2, 0),
  line('b', 'rice', 3, 0),
  line('c', 'tea', 0, 2),
  line('d', 'oats', 1, 0, {
    group: {
      id: 'g1',
      name: 'Breakfast cereal',
      rule: 'any',
      ruleConfirmed: true,
      members: [{ itemId: 'oats', productId: 'product-oats', name: 'Rolled Oats', onHand: 0 }],
    } as unknown as ShoppingListEntry['group'],
  }),
];

const setup = () => {
  const exportBodies: unknown[] = [];
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/providers') return Promise.resolve(json([kroger]));
    if (url === '/api/shopping-list/export') {
      exportBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return Promise.resolve(json({ exported: 3 }));
    }
    if (url.includes('status=1')) {
      return Promise.resolve(json({
        cursor: 'c1', listStale: false, items: [], offList: [], stores: [], attentionGroups: [],
        storeDisabled: null, lastTripEndedAt: null, lastTripEndedBy: null, cart: { kroger: { state: 'open', sentLines: 1, openSince: new Date().toISOString() } },
      }));
    }
    if (url.startsWith('/api/shopping-list') && init?.method === undefined) return Promise.resolve(json(entries));
    if (url === '/api/inventory') {
      return Promise.resolve(json([
        inventoryItem('peas', 'Green Peas'),
        inventoryItem('rice', 'Brown Rice'),
        inventoryItem('tea', 'Green Tea'),
        inventoryItem('oats', 'Oat Bran'),
      ]));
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
  return { exportBodies };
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

describe('Shopping list search', () => {
  it('filters rows across sections and hides a section with no matches', async () => {
    setup();
    const box = await screen.findByRole('searchbox', { name: 'Search shopping list' });
    fireEvent.change(box, { target: { value: 'GREEN' } });
    const toSend = screen.getByRole('region', { name: 'To send' });
    expect(within(toSend).getByText('Green Peas')).toBeInTheDocument();
    expect(within(toSend).queryByText('Brown Rice')).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'In your Kroger cart' })).getByText('Green Tea')).toBeInTheDocument();

    fireEvent.change(box, { target: { value: 'tea' } });
    expect(screen.queryByRole('region', { name: 'To send' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'In your Kroger cart' })).toBeInTheDocument();
  });

  it('matches a group row by its group name and by a member name', async () => {
    setup();
    const box = await screen.findByRole('searchbox', { name: 'Search shopping list' });
    fireEvent.change(box, { target: { value: 'cereal' } });
    expect(within(screen.getByRole('region', { name: 'To send' })).getByText('Rolled Oats')).toBeInTheDocument();
    expect(screen.queryByText('Green Peas')).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'rolled' } });
    expect(screen.getByText('Rolled Oats')).toBeInTheDocument();
  });

  it('says nothing matches and restores every row from Clear search', async () => {
    setup();
    const box = await screen.findByRole('searchbox', { name: 'Search shopping list' });
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(screen.getByText('No items match “zzz”.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Clear search'));
    expect(box).toHaveValue('');
    expect(screen.queryByText(/No items match/)).not.toBeInTheDocument();
    for (const name of ['Green Peas', 'Brown Rice', 'Green Tea', 'Rolled Oats']) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
  });

  it('still sends every line, and counts the whole list, while a search is active', async () => {
    const { exportBodies } = setup();
    const box = await screen.findByRole('searchbox', { name: 'Search shopping list' });
    const before = screen.getByRole('button', { name: /Send to Kroger/ }).textContent;
    fireEvent.change(box, { target: { value: 'peas' } });
    expect(screen.queryByText('Brown Rice')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send to Kroger/ }).textContent).toBe(before);
    fireEvent.click(screen.getByRole('button', { name: /Send to Kroger/ }));
    await waitFor(() => expect(exportBodies).toHaveLength(1));
    expect(exportBodies[0]).toEqual({ provider: 'kroger' });
  });
});
