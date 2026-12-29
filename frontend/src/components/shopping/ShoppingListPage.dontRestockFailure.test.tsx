import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastHost } from '@stockbot/ui/primitives';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OFFLINE_SENTENCE } from '@stockbot/shared/contract';
import { shoppingListEntry } from '../../testFixtures/wire';
import { ShoppingListPage } from './ShoppingListPage';
import '../../App.css';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    statusText: status >= 400 ? 'Request failed' : 'OK',
    headers: { 'Content-Type': 'application/json' },
  });

const inventory = [{
  item: {
    id: 'tea',
    product: { id: 'p-tea', name: 'Green Tea', category: 'Pantry', unitOfMeasure: 'boxes' },
    targetQuantity: 2,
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
    itemId: 'tea', productId: 'p-tea', name: 'Green Tea', unit: 'boxes', target: { kind: 'amount', value: 2 },
    level: 'low', sourceLabel: '', valueLabel: '2', rowSource: '', chain: [],
    categories: [{ id: 'cat-1', name: 'Pantry' }], setLabel: '2 boxes',
  }],
  categories: [{ id: 'cat-1', name: 'Pantry' }],
  notRestocked: 0,
  suggestionCount: 0,
};

const preview = { title: 'Stop restocking Pantry?', body: '1 item stops.', stop: [], keep: [], confirm: 'Stop restocking' };

type Failure = 'server' | 'offline';

const setup = (route: { url: string; method: string; fail: () => Failure | null; ok: () => unknown; hold?: Promise<void> }) => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url === '/api/providers') return Promise.resolve(jsonResponse([]));
    if (url.startsWith('/api/shopping-list') && method === 'GET') {
      return Promise.resolve(jsonResponse([shoppingListEntry({ id: 'manual-1', itemId: 'tea', quantity: 2, source: 'manual', purchasedAt: null })]));
    }
    if (url === '/api/inventory') return Promise.resolve(jsonResponse(inventory));
    if (url === '/api/restock') return Promise.resolve(jsonResponse(restockBody));
    if (url === '/api/groups') return Promise.resolve(jsonResponse([]));
    if (url === '/api/restock/categories/cat-1/preview' && route.url !== url) return Promise.resolve(jsonResponse(preview));
    if (url === route.url && method === route.method) {
      calls.push(url);
      if (route.hold) {
        return route.hold.then(() => {
          const held = route.fail();
          if (held === 'server') return jsonResponse({ error: 'boom' }, 500);
          return jsonResponse(route.ok());
        });
      }
      const failure = route.fail();
      if (failure === 'offline') return Promise.reject(new TypeError('Failed to fetch'));
      if (failure === 'server') return Promise.resolve(jsonResponse({ error: 'boom' }, 500));
      return Promise.resolve(jsonResponse(route.ok()));
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  }));
  render(
    <>
      <ToastHost />
      <MemoryRouter><ShoppingListPage /></MemoryRouter>
    </>,
  );
  return calls;
};

const openRowMenu = async (item: string) => {
  const table = await screen.findByRole('region', { name: 'Shopping plan entries' });
  await within(table).findByText('Green Tea');
  fireEvent.click(await screen.findByRole('button', { name: 'Actions for Green Tea' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
  return table;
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

describe.each<[Failure, string]>([
  ['server', "Couldn't stop restocking. Try again."],
  ['offline', OFFLINE_SENTENCE],
])('Shopping list Don\'t restock failing (%s)', (failure, message) => {
  it('row menu shows the message beside the row, then clears it on a successful retry', async () => {
    let failing: Failure | null = failure;
    const calls = setup({
      url: '/api/restock/items/tea/dont-restock',
      method: 'POST',
      fail: () => failing,
      ok: () => ({ title: 'Green Tea', detail: '', previous: { kind: 'amount', value: 2 } }),
    });
    const table = await openRowMenu("Don't restock Green Tea");
    const alert = await within(table).findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(within(table).getByText('Green Tea')).toBeInTheDocument();
    expect(calls).toHaveLength(1);

    failing = null;
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Green Tea' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: "Don't restock Green Tea" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    await waitFor(() => expect(within(table).queryByRole('alert')).not.toBeInTheDocument());
  });

  it('category preview from the row menu shows a message and opens no dialog', async () => {
    const calls = setup({
      url: '/api/restock/categories/cat-1/preview',
      method: 'POST',
      fail: () => failure,
      ok: () => preview,
    });
    const table = await openRowMenu("Don't restock Pantry…");
    await waitFor(() => expect(calls).toHaveLength(1));
    const alert = await within(table).findByRole('alert');
    expect(alert).toHaveTextContent(failure === 'offline' ? OFFLINE_SENTENCE : "Couldn't check what would stop. Try again.");
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Stop dialog keeps open with the message, then closes on a successful retry', async () => {
    let failing: Failure | null = failure;
    let confirmCalls = 0;
    const calls = setup({
      url: '/api/restock/categories/cat-1/target',
      method: 'PUT',
      fail: () => { confirmCalls += 1; return failing; },
      ok: () => ({}),
    });
    await openRowMenu("Don't restock Pantry…");
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop restocking' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Stop restocking' })).not.toBeDisabled();
    expect(confirmCalls).toBe(1);
    expect(calls).toHaveLength(1);

    failing = null;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop restocking' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('Shopping list Stop dialog while the request is pending', () => {
  it('disables the confirm button until the response arrives, then re-enables it with the alert', async () => {
    let release: () => void = () => {};
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const calls = setup({
      url: '/api/restock/categories/cat-1/target',
      method: 'PUT',
      fail: () => 'server',
      ok: () => ({}),
      hold,
    });
    await openRowMenu("Don't restock Pantry…");
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Stop restocking' });
    fireEvent.click(confirm);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Stop restocking' })).toBeDisabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop restocking' }));
    expect(calls).toHaveLength(1);

    release();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't stop restocking. Try again.");
    expect(within(dialog).getByRole('button', { name: 'Stop restocking' })).not.toBeDisabled();
    expect(calls).toHaveLength(1);
  });
});
