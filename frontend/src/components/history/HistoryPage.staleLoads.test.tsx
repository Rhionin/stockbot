import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HistoryMove, HistoryView } from '@stockbot/shared/types';
import { HistoryPage } from './HistoryPage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Held = { resolve: (response: Response) => void; reject: (error: unknown) => void };

const ITEM_HISTORY = '/api/items/item-1/history';
const SAVED_KEY = 'stockbot:last-known:anon:history:item:item-1';

const move = (id: string, quantity: number): HistoryMove => ({
  id, itemId: 'item-1', direction: 'out', quantity, at: '2026-10-10T12:14:00Z', source: 'manual',
  productId: 'prod-1', productName: 'Beans',
});

const historyWith = (moves: HistoryMove[], nextBefore?: string): HistoryView => ({
  kind: 'product', id: 'item-1', productId: 'prod-1', shelved: false, name: 'Beans', onHand: 4,
  pace: {
    known: false, usesSoFar: 1, usesNeeded: 3, trackingSince: '2026-08-01T00:00:00Z', sparkline: [],
  } as unknown as HistoryView['pace'],
  reason: { kind: 'rate', buy: 0, target: 0, need: 0, onHand: 0, months: 0, owed: 0 },
  moves,
  ...(nextBefore === undefined ? {} : { nextBefore }),
});

const page = (prefix: string, from: number, count: number) =>
  Array.from({ length: count }, (_, index) => move(`${prefix}-${from + index}`, from + index + 1));

/** Every history read waits until the test answers it, in whatever order the test picks. */
function holdHistoryReads() {
  const reads: Array<{ url: string; held: Held }> = [];
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.startsWith(ITEM_HISTORY)) return Promise.reject(new Error(url));
    return new Promise<Response>((resolve, reject) => {
      reads.push({ url, held: { resolve, reject } });
    });
  }));
  const read = async (index: number, url = ITEM_HISTORY) => {
    await waitFor(() => expect(reads.length).toBeGreaterThan(index));
    const found = reads[index]!;
    expect(found.url).toBe(url);
    return found.held;
  };
  return { read };
}

const answer = async (request: Held, response: Response) => {
  await act(async () => { request.resolve(response); });
};

const savedQuantities = () => {
  const raw = localStorage.getItem(SAVED_KEY);
  if (raw === null) return null;
  const saved = JSON.parse(raw) as { data: HistoryView };
  return saved.data.moves.map((row) => row.quantity);
};

function renderInline(onFailed = vi.fn()) {
  const view = render(
    <MemoryRouter><HistoryPage inlineItemId="item-1" onFailed={onFailed} /></MemoryRouter>,
  );
  const reload = (revision: number) => {
    view.rerender(<MemoryRouter><HistoryPage inlineItemId="item-1" onFailed={onFailed} revision={revision} /></MemoryRouter>);
  };
  return { ...view, reload, onFailed };
}

describe('HistoryPage with overlapping loads', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    localStorage.clear();
  });

  it('keeps the newer load on screen and in the saved copy when an older load answers last', async () => {
    const reads = holdHistoryReads();
    const { reload } = renderInline();
    const older = await reads.read(0);
    reload(1);
    const newer = await reads.read(1);

    await answer(newer, json(historyWith([move('fresh', 3)])));
    expect(await screen.findByText('Used 3')).toBeInTheDocument();
    await answer(older, json(historyWith([move('stale', 1)])));

    expect(screen.getByText('Used 3')).toBeInTheDocument();
    expect(screen.queryByText('Used 1')).not.toBeInTheDocument();
    expect(savedQuantities()).toEqual([3]);
  });

  it('shows no load error when an older load fails after a newer one succeeded', async () => {
    const reads = holdHistoryReads();
    const { reload, onFailed } = renderInline();
    const older = await reads.read(0);
    reload(1);
    await answer(await reads.read(1), json(historyWith([move('fresh', 3)])));
    expect(await screen.findByText('Used 3')).toBeInTheDocument();

    await act(async () => { older.resolve(json({ error: 'busy', code: 'internal' }, 500)); });

    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(onFailed).not.toHaveBeenCalled();
    expect(screen.getByText('Used 3')).toBeInTheDocument();
  });

  it('still reports the newest load failing', async () => {
    const reads = holdHistoryReads();
    const { onFailed } = renderInline();
    await act(async () => { (await reads.read(0)).resolve(json({ error: 'busy', code: 'internal' }, 500)); });
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  it('does not report a failure from an inline history that has already closed', async () => {
    const reads = holdHistoryReads();
    const { unmount, onFailed } = renderInline();
    const pendingRead = await reads.read(0);
    unmount();

    await act(async () => { pendingRead.resolve(json({ error: 'busy', code: 'internal' }, 500)); });

    expect(onFailed).not.toHaveBeenCalled();
  });

  it('drops a Show more page that answers after a reload replaced the list', async () => {
    const reads = holdHistoryReads();
    const { reload } = renderInline();
    await answer(await reads.read(0), json(historyWith(page('first', 0, 40), 'cursor-1')));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(40));

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    const olderPage = await reads.read(1, `${ITEM_HISTORY}?before=cursor-1`);
    reload(1);
    await answer(await reads.read(2), json(historyWith(page('fresh', 100, 40), 'cursor-9')));
    expect(await screen.findByText('Used 101')).toBeInTheDocument();

    await answer(olderPage, json(historyWith(page('first', 40, 40), 'cursor-2')));

    expect(screen.getAllByRole('listitem')).toHaveLength(40);
    expect(screen.queryByText('Used 41')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show more' })).toBeEnabled();
  });
});
