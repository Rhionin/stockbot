import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HistoryMove, HistoryView } from '@stockbot/shared/types';
import { stockOutItem } from '../../api/client';
import { LAST_KNOWN_VERSION } from '../../api/lastKnown';
import { HistoryPage } from './HistoryPage';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const move = (id: string, itemId: string, quantity: number): HistoryMove => ({
  id, itemId, direction: 'out', quantity, at: '2026-10-10T12:14:00Z', source: 'manual',
  productId: `prod-${itemId}`, productName: 'Beans',
});

const historyOf = (itemId: string, name: string, quantity: number): HistoryView => ({
  kind: 'product', id: itemId, productId: `prod-${itemId}`, shelved: false, name, onHand: 4,
  pace: {
    known: false, usesSoFar: 1, usesNeeded: 3, trackingSince: '2026-08-01T00:00:00Z', sparkline: [],
  } as unknown as HistoryView['pace'],
  reason: { kind: 'rate', buy: 0, target: 0, need: 0, onHand: 0, months: 0, owed: 0 },
  moves: [move(`move-${itemId}`, itemId, quantity)],
});

const seed = (itemId: string, view: HistoryView, savedAt = new Date(2026, 9, 10, 14, 5).getTime()) => {
  localStorage.setItem(`stockbot:last-known:anon:history:item:${itemId}`,
    JSON.stringify({ v: LAST_KNOWN_VERSION, savedAt, data: view }));
};

function network(answers: Record<string, () => Promise<Response>>) {
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    const answer = answers[url];
    return answer === undefined ? Promise.resolve(json([])) : answer();
  }));
}

const renderHistory = (itemId: string) => render(
  <MemoryRouter initialEntries={[`/inventory/${itemId}/history`]}>
    <Routes><Route path="/inventory/:itemId/history" element={<HistoryPage />} /></Routes>
  </MemoryRouter>,
);

describe('History saved copy', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    localStorage.clear();
  });

  it('draws the saved rows at once with Updating, locks actions, then swaps in fresh data', async () => {
    seed('item-1', historyOf('item-1', 'Old Beans', 1));
    let answer: (response: Response) => void = () => {};
    network({ '/api/items/item-1/history': () => new Promise<Response>((resolve) => { answer = resolve; }) });
    renderHistory('item-1');

    expect(screen.getByRole('heading', { name: 'Old Beans' })).toBeInTheDocument();
    expect(screen.getByText('Updating…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Actions for Used 1/ })).toBeDisabled();

    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/items/item-1/history', expect.anything()));
    await act(async () => { answer(json(historyOf('item-1', 'New Beans', 3))); });
    await waitFor(() => expect(screen.getByRole('heading', { name: 'New Beans' })).toBeInTheDocument());
    expect(screen.queryByText('Updating…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Actions for Used 3/ })).toBeEnabled();
  });

  it('never draws one item\'s saved copy for another', async () => {
    seed('item-1', historyOf('item-1', 'Old Beans', 1));
    network({ '/api/items/item-2/history': () => new Promise<Response>(() => {}) });
    renderHistory('item-2');
    expect(screen.queryByText('Old Beans')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Loading history')).toBeInTheDocument();
  });

  it('shows loading, not old rows, after a write', async () => {
    seed('item-1', historyOf('item-1', 'Old Beans', 1));
    network({
      '/api/inventory/item-1/stock-out': () => Promise.resolve(json({})),
      '/api/items/item-1/history': () => new Promise<Response>(() => {}),
    });
    await stockOutItem('item-1');
    renderHistory('item-1');
    expect(screen.queryByText('Old Beans')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Loading history')).toBeInTheDocument();
  });

  it('keeps the saved copy and says when it was saved if the load fails offline', async () => {
    seed('item-1', historyOf('item-1', 'Old Beans', 1), new Date(2026, 9, 10, 14, 5).getTime());
    network({ '/api/items/item-1/history': () => Promise.reject(new TypeError('Failed to fetch')) });
    renderHistory('item-1');
    const at = new Date(2026, 9, 10, 14, 5).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    expect(await screen.findByText(`Couldn't refresh. Showing what we knew at ${at}.`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Old Beans' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Actions for Used 1/ })).toBeDisabled();
  });
});
