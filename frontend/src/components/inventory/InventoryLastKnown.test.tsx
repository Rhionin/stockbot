import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { raiseOfflineBanner } from '@stockbot/shared/contract';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '@stockbot/shared/types';
import { loginAccount, logout, stockOutItem, switchHousehold } from '../../api/client';
import { LAST_KNOWN_VERSION } from '../../api/lastKnown';
import { InventoryPage } from './InventoryPage';
import { ADD_ITEM_BUTTON } from './noBarcodeCopy';

class FakeEventSource {
  addEventListener() { /* no live events */ }
  close() { /* nothing to close */ }
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const row = (id: string, name: string): InventoryItem => ({
  item: {
    id, userId: 'user-1', productId: `product-${id}`,
    product: { id: `product-${id}`, name, category: 'Dairy', unitOfMeasure: 'unit' },
    targetQuantity: null, createdAt: '2026-01-01T00:00:00Z', replenishmentMode: 'target',
  },
  instanceCount: 1, nearExpiryCount: 0, expiredCount: 0, needsAttention: false,
});

const session = (userId: string, householdId: string) => ({
  user: { id: userId, email: `${userId}@example.test`, name: userId },
  kind: 'account', memberships: [], households: [], activeHouseholdId: householdId, operator: false,
});

// One network: the inventory read waits until the test answers it.
interface Network {
  answer: (items: InventoryItem[]) => void;
  fail: () => void;
  sessionFor: { value: ReturnType<typeof session> };
  inventoryCalls: () => number;
}

function installNetwork(initial: InventoryItem[] | 'pending', household = { user: 'user-1', id: 'house-a' }): Network {
  let calls = 0;
  let pending: Array<{ resolve: (response: Response) => void; reject: (error: Error) => void }> = [];
  let current: InventoryItem[] | 'pending' = initial;
  const sessionFor = { value: session(household.user, household.id) };
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/inventory') {
      calls += 1;
      if (current !== 'pending') return Promise.resolve(jsonResponse(current));
      return new Promise<Response>((resolve, reject) => { pending.push({ resolve, reject }); });
    }
    if (url === '/api/auth/login' || url === '/api/auth/session/household') return Promise.resolve(jsonResponse(sessionFor.value));
    if (url === '/api/auth/logout') return Promise.resolve(new Response(null, { status: 204 }));
    if (url.startsWith('/api/inventory/') && url.endsWith('/stock-out')) return Promise.resolve(jsonResponse({}));
    if (url === '/api/restock' || url === '/api/settings/supply') return Promise.resolve(jsonResponse(null));
    return Promise.resolve(jsonResponse([]));
  }));
  return {
    answer(items) {
      current = items;
      for (const request of pending) request.resolve(jsonResponse(items));
      pending = [];
    },
    fail() {
      for (const request of pending) request.reject(new TypeError('Failed to fetch'));
      pending = [];
    },
    sessionFor,
    inventoryCalls: () => calls,
  };
}

const hasSavedEntry = (): boolean =>
  Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).some((key) => key?.endsWith(':inventory') === true);

const renderPage = () => render(<MemoryRouter initialEntries={['/inventory']}><InventoryPage /></MemoryRouter>);

// Loads the page once against a working network so a saved copy exists, then
// closes it, as when the app is reopened later.
async function seedSavedCopy(items: InventoryItem[], name: string): Promise<void> {
  installNetwork(items);
  renderPage();
  await screen.findByText(name);
  await waitFor(() => { expect(hasSavedEntry()).toBe(true); });
  cleanup();
}

describe('Inventory last-known copy', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { vi.useRealTimers(); });

  it('shows the saved items at once with Updating… and locked actions, then swaps in fresh data', async () => {
    await seedSavedCopy([row('milk', 'Saved Oat Milk')], 'Saved Oat Milk');
    const network = installNetwork('pending');
    renderPage();

    expect(screen.getByText('Saved Oat Milk')).toBeInTheDocument();
    expect(screen.getByText('Updating…')).toBeInTheDocument();
    expect(screen.queryByText('Loading inventory')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: ADD_ITEM_BUTTON })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Select' })).toBeDisabled();

    await act(async () => { network.answer([row('eggs', 'Fresh Eggs')]); await Promise.resolve(); });

    expect(await screen.findByText('Fresh Eggs')).toBeInTheDocument();
    expect(screen.queryByText('Saved Oat Milk')).not.toBeInTheDocument();
    expect(screen.queryByText('Updating…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: ADD_ITEM_BUTTON })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Select' })).toBeEnabled();
  });

  it('keeps the saved copy, its time and the locks when the refresh fails', async () => {
    await seedSavedCopy([row('milk', 'Saved Oat Milk')], 'Saved Oat Milk');
    const network = installNetwork('pending');
    renderPage();
    await waitFor(() => { expect(network.inventoryCalls()).toBe(1); });
    await act(async () => { raiseOfflineBanner(); network.fail(); await Promise.resolve(); });

    expect(await screen.findByText(/Couldn't refresh\. Showing what we knew at /)).toBeInTheDocument();
    expect(screen.getByText('Saved Oat Milk')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ADD_ITEM_BUTTON })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Select' })).toBeDisabled();
  });

  it('shows the loading state, not the old list, after a stock-out write', async () => {
    await seedSavedCopy([row('milk', 'Saved Oat Milk')], 'Saved Oat Milk');
    installNetwork('pending');
    await stockOutItem('milk');
    renderPage();

    expect(screen.getByText('Loading inventory')).toBeInTheDocument();
    expect(screen.queryByText('Saved Oat Milk')).not.toBeInTheDocument();
  });

  it('does not save an answer that began before a write', async () => {
    const network = installNetwork('pending');
    renderPage();
    await waitFor(() => { expect(network.inventoryCalls()).toBe(1); });
    await stockOutItem('milk');
    await act(async () => { network.answer([row('milk', 'Old Oat Milk')]); await Promise.resolve(); });
    await screen.findByText('Old Oat Milk');
    cleanup();

    installNetwork('pending');
    renderPage();
    expect(screen.getByText('Loading inventory')).toBeInTheDocument();
    expect(screen.queryByText('Old Oat Milk')).not.toBeInTheDocument();
  });

  it('never draws a signed-out account\'s copy after signing back in', async () => {
    installNetwork('pending');
    await loginAccount({ email: 'user-1@example.test', password: 'x' });
    cleanup();
    const first = installNetwork([row('milk', 'Private Milk')]);
    await loginAccount({ email: 'user-1@example.test', password: 'x' });
    renderPage();
    await screen.findByText('Private Milk');
    await waitFor(() => { expect(hasSavedEntry()).toBe(true); });
    cleanup();
    expect(first.inventoryCalls()).toBe(1);

    await logout();
    installNetwork('pending');
    await loginAccount({ email: 'user-1@example.test', password: 'x' });
    renderPage();
    expect(screen.getByText('Loading inventory')).toBeInTheDocument();
    expect(screen.queryByText('Private Milk')).not.toBeInTheDocument();
  });

  it('never draws one household\'s copy for another, or after switching back', async () => {
    const network = installNetwork([row('milk', 'House A Milk')]);
    await loginAccount({ email: 'user-1@example.test', password: 'x' });
    renderPage();
    await screen.findByText('House A Milk');
    await waitFor(() => { expect(hasSavedEntry()).toBe(true); });
    cleanup();

    network.sessionFor.value = session('user-1', 'house-b');
    await switchHousehold('house-b');
    installNetwork('pending');
    renderPage();
    expect(screen.getByText('Loading inventory')).toBeInTheDocument();
    expect(screen.queryByText('House A Milk')).not.toBeInTheDocument();
    cleanup();

    const back = installNetwork('pending');
    back.sessionFor.value = session('user-1', 'house-a');
    await switchHousehold('house-a');
    renderPage();
    expect(screen.getByText('Loading inventory')).toBeInTheDocument();
    expect(screen.queryByText('House A Milk')).not.toBeInTheDocument();
  });

  it('ignores a saved copy from another schema version', async () => {
    await seedSavedCopy([row('milk', 'Saved Oat Milk')], 'Saved Oat Milk');
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      const raw = key === null ? null : localStorage.getItem(key);
      if (key !== null && raw !== null && raw.startsWith('{')) {
        localStorage.setItem(key, raw.replace(`"v":${LAST_KNOWN_VERSION}`, `"v":${LAST_KNOWN_VERSION + 1}`));
      }
    }
    installNetwork('pending');
    renderPage();

    expect(screen.getByText('Loading inventory')).toBeInTheDocument();
    expect(screen.queryByText('Saved Oat Milk')).not.toBeInTheDocument();
  });
});
