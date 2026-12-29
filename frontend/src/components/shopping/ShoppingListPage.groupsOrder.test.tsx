import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastHost } from '@stockbot/ui/primitives';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '@stockbot/shared/types';
import { shoppingListEntry } from '../../testFixtures/wire';
import { ShoppingListPage } from './ShoppingListPage';
import '../../App.css';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const inventoryItem = (): InventoryItem => ({
  item: {
    id: 'item-a',
    userId: 'user-1',
    productId: 'p-a',
    product: { id: 'p-a', name: 'Cracker A', category: 'Pantry', unitOfMeasure: 'boxes' },
    targetQuantity: null,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 1,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
});

const members = [{ itemId: 'item-a', productId: 'p-a', name: 'Cracker A', onHand: 0 }];

const group = (version: string, months: number) => ({
  id: 'grp-snacks',
  name: 'Synth Snacks',
  rule: 'favorite',
  ruleConfirmed: true,
  members,
  runningLow: false,
  target: { kind: 'months', value: months, unit: 'months', status: 'ok', blockers: [] },
  amountAvailable: false,
  amountUnit: null,
  amountBlockers: [],
  defaultKind: 'months',
  defaultMonths: 3,
  version,
});

interface Deferred {
  promise: Promise<Response>;
  resolve: (body: unknown) => void;
}

const deferred = (): Deferred => {
  let resolve: (body: unknown) => void = () => undefined;
  const promise = new Promise<Response>((done) => {
    resolve = (body) => done(json(body));
  });
  return { promise, resolve };
};

const entry = shoppingListEntry({
  id: 'line-group-1',
  itemId: 'item-a',
  quantity: 2,
  source: 'manual',
  purchasedAt: null,
  provider: 'kroger',
  group: { id: 'grp-snacks', name: 'Synth Snacks', rule: 'favorite', ruleConfirmed: true, members },
});

const restockBody = {
  household: { kind: 'months', value: 2 },
  householdLabel: '2 months',
  appliesTo: 1,
  itemCount: 1,
  items: [{
    itemId: 'item-a', productId: 'p-a', name: 'Cracker A', unit: 'boxes', target: { kind: 'amount', value: 2 },
    level: 'low', sourceLabel: 'item', valueLabel: '2', rowSource: 'item', chain: [], categories: [], setLabel: '2 boxes',
  }],
  categories: [],
  notRestocked: 0,
  suggestionCount: 0,
};

// groupsRead(callNumber) decides each /api/groups read, counting from 1.
const setup = (groupsRead: (call: number) => Promise<Response>) => {
  const targetBodies: string[] = [];
  let groupCalls = 0;
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url === '/api/providers') {
      return Promise.resolve(json([{
        id: 'kroger',
        displayName: 'Kroger',
        capabilities: { auth: 'oauth2_authorization_code', delivery: 'server_push', confirmation: 'per_request', mutation: 'add_only', identity: 'derived' },
        connectionState: 'connected',
        credentialsConfigured: true,
      }]));
    }
    if (url.includes('status=1')) {
      return Promise.resolve(json({
        cursor: 'c1', listStale: false, items: [], offList: [], stores: [], attentionGroups: [], storeDisabled: null, lastTripEndedAt: null, lastTripEndedBy: null, cart: {},
      }));
    }
    if (url.startsWith('/api/shopping-list') && method === 'GET') return Promise.resolve(json([entry]));
    if (url === '/api/inventory') return Promise.resolve(json([inventoryItem()]));
    if (url === '/api/restock') return Promise.resolve(json(restockBody));
    if (url === '/api/stores') {
      return Promise.resolve(json({ stores: [], defaultStoreId: null, lookupsEnabled: false, canConnect: false }));
    }
    if (url === '/api/groups' && method === 'GET') {
      groupCalls += 1;
      return groupsRead(groupCalls);
    }
    if (url === '/api/shopping-list/items/line-group-1/adjustment?provider=kroger' && method === 'PUT') {
      return Promise.resolve(json({ adjustment: 0 }));
    }
    if (url === '/api/groups/grp-snacks/target' && method === 'PUT') {
      targetBodies.push(String(init?.body));
      return Promise.resolve(json(group('v9', 6)));
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  }));
  render(
    <>
      <ToastHost />
      <MemoryRouter>
        <ShoppingListPage />
      </MemoryRouter>
    </>,
  );
  return { targetBodies, calls: () => groupCalls };
};

const skipThisTrip = async () => {
  const amount = await screen.findByRole('textbox', { name: 'Amount for Cracker A' });
  fireEvent.change(amount, { target: { value: '0' } });
  fireEvent.blur(amount);
  return screen.findByRole('button', { name: "Don't restock the Synth Snacks group" });
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: /prefers-reduced-motion/.test(query), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }) as unknown as MediaQueryList);
});

describe('Shopping list groups read ordering', () => {
  it('keeps the newest refresh groups when an older groups read finishes last', async () => {
    const older = deferred();
    const newer = deferred();
    const { targetBodies, calls } = setup((call) => {
      if (call === 1) return older.promise;
      if (call === 2) return newer.promise;
      return new Promise<Response>(() => undefined);
    });
    await waitFor(() => expect(calls()).toBe(1));
    act(() => { window.dispatchEvent(new Event('stockbot:item-changed')); });
    await waitFor(() => expect(calls()).toBe(2));
    await act(async () => { newer.resolve([group('v2', 6)]); });
    await act(async () => { older.resolve([group('v1', 3)]); });

    fireEvent.click(await skipThisTrip());
    await waitFor(() => expect(targetBodies).toEqual([JSON.stringify({ dontRestock: true, expectedVersion: 'v2' })]));
  });

  it('keeps the last known groups when a later groups read fails', async () => {
    const { targetBodies } = setup((call) => (
      call === 1 ? Promise.resolve(json([group('v1', 6)])) : Promise.reject(new Error('offline'))
    ));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Amount for Cracker A' })).toBeInTheDocument());
    fireEvent.click(await skipThisTrip());
    await waitFor(() => expect(targetBodies).toEqual([JSON.stringify({ dontRestock: true, expectedVersion: 'v1' })]));

    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(targetBodies).toHaveLength(2));
    expect(targetBodies[1]).toBe(JSON.stringify({ kind: 'months', value: 6 }));
  });
});
