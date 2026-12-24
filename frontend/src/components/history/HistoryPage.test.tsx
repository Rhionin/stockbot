import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { undoPreviewPath } from '@stockbot/shared/contract';
import type { HistoryView } from '@stockbot/shared/types';
import { HistoryPage } from './HistoryPage';
import { PaneHost } from '../inventory/PaneHost';
import { paceReason } from '../../testFixtures/wire';
import { installFakeBackend, jsonReply, type FakeBackend } from '../../test/fakeBackend';

const view: HistoryView = {
  kind: 'product',
  id: 'item-1',
  productId: 'prod-1',
  shelved: false,
  name: 'Black Beans',
  detail: '15 oz cans',
  onHand: 4,
  pace: {
    known: true,
    daysBetweenUses: 2.7,
    daysLeft: 11,
    daysLeftKnown: true,
    usesSoFar: 11,
    usesNeeded: 3,
    trackingSince: '2026-08-01T00:00:00Z',
    windowStart: '2026-08-10T00:00:00Z',
    windowDays: 62,
    windowCount: 23,
    sparkline: [0, 1, 0, 2, 1, 0, 1],
  },
  reason: paceReason({ kind: 'rate', buy: 2, target: 5, onHand: 4, months: 3 }),
  moves: [
    {
      id: 'move-out',
      itemId: 'item-1',
      direction: 'out',
      quantity: 1,
      at: '2026-10-10T12:14:00Z',
      source: 'scan',
      productId: 'prod-1',
      productName: 'Black Beans',
    },
    {
      id: 'move-in',
      itemId: 'item-1',
      direction: 'in',
      quantity: 6,
      at: '2026-10-08T15:05:00Z',
      source: 'manual',
      productId: 'prod-1',
      productName: 'Black Beans',
    },
  ],
};

let backend: FakeBackend;
const ITEM_HISTORY = '/api/items/item-1/history';
const seedItem = (next: object) => backend.on('GET', ITEM_HISTORY, next);
const previewRequests = () => backend.requests.filter((r) => r.path.endsWith('/preview'));
const unreadablePreview = () => Promise.reject(new TypeError('Failed to fetch'));
const moveRequests = (method: string) => backend.requests.filter((r) => r.method === method && r.path.startsWith('/api/moves/') && !r.path.endsWith('/preview'));
// Fake backends answer on microtasks, so draining them settles the page without a timer.
const settle = () => act(async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); });

const renderHistory = (path = '/inventory/item-1/history') => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/inventory/:itemId/history" element={<HistoryPage />} />
      <Route path="/groups/:groupId/history" element={<HistoryPage />} />
    </Routes>
  </MemoryRouter>,
);

describe('HistoryPage', () => {
  beforeEach(() => {
    localStorage.clear();
    backend = installFakeBackend()
      .on('GET', ITEM_HISTORY, view)
      .on('GET', '/api/groups/group-1/history', { ...view, kind: 'group', name: 'Beans' })
      .on('GET', /\/api\/moves\/.*\/preview$/, { effects: [] });
  });

  const hideLine = 'Black Beans will be hidden from your inventory again, since none are on hand.';
  const pairBody = 'This removes both the add and the take-out for Black Beans, as if neither happened.';
  const previewEffect = (reshelvesOnUndo: boolean, stockInMoveId = 'move-backfill') => ({
    effects: [{
      itemId: 'item-1',
      productId: 'prod-1',
      name: 'Black Beans',
      stockInMoveId,
      stockOutMoveId: 'move-out-pair',
      onHand: 0,
      reshelvesOnUndo,
    }],
  });

  it('lists every inline move at once, with no filters and no show more', async () => {
    const moves = Array.from({ length: 12 }, (_, index) => ({
      ...view.moves[0]!, id: `move-${index}`, quantity: index + 1,
      direction: index < 7 ? 'out' as const : 'in' as const,
    }));
    seedItem({ ...view, moves });
    render(<><MemoryRouter><HistoryPage inlineItemId="item-1" /></MemoryRouter></>);

    await screen.findByText('Used 1');
    expect(screen.getAllByRole('listitem')).toHaveLength(12);
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Which moves to show' })).not.toBeInTheDocument();
  });

  it('leaves the stock standing to the item pane and hands it the read', async () => {
    const onView = vi.fn();
    render(<><MemoryRouter><HistoryPage inlineItemId="item-1" onView={onView} /></MemoryRouter></>);

    await screen.findByText('Used 1');
    await waitFor(() => expect(onView).toHaveBeenCalledWith(expect.objectContaining({ onHand: 4 })));
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
    expect(screen.queryByText('1 short')).not.toBeInTheDocument();
  });

  it('keeps Show more until the server says nothing older is left', async () => {
    const page = (from: number, count: number) => Array.from({ length: count }, (_, index) => ({
      ...view.moves[0]!, id: `move-${from + index}`, quantity: from + index + 1,
    }));
    seedItem({ ...view, moves: page(0, 40), nextBefore: 'cursor-1' });
    backend.on('GET', `${ITEM_HISTORY}?before=cursor-1`, { ...view, moves: page(40, 40), nextBefore: 'cursor-2' });
    backend.on('GET', `${ITEM_HISTORY}?before=cursor-2`, { ...view, moves: page(80, 5) });
    render(<><MemoryRouter><HistoryPage inlineItemId="item-1" /></MemoryRouter></>);

    await screen.findByText('Used 1');
    expect(screen.getAllByRole('listitem')).toHaveLength(40);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(80));
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(85));
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('shows no Show more when the server reports nothing older', async () => {
    const moves = Array.from({ length: 40 }, (_, index) => ({ ...view.moves[0]!, id: `move-${index}`, quantity: index + 1 }));
    seedItem({ ...view, moves });
    render(<><MemoryRouter><HistoryPage inlineItemId="item-1" /></MemoryRouter></>);

    await screen.findByText('Used 1');
    expect(screen.getAllByRole('listitem')).toHaveLength(40);
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('opens the inline history with the stock chart and leaves the working to the rate', async () => {
    render(<><MemoryRouter><HistoryPage inlineItemId="item-1" /></MemoryRouter></>);

    const firstMove = await screen.findByText('Used 1');
    const chart = screen.getByRole('group', { name: 'Stock on hand over time' });
    expect(chart.compareDocumentPosition(firstMove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(/62 days ÷/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Every use counts/)).not.toBeInTheDocument();
  });

  it('marks the uses that counted and dims starting stock', async () => {
    seedItem({
      ...view,
      moves: [
        { ...view.moves[0]!, id: 'use-new', direction: 'out' as const, quantity: 1, at: '2026-10-10T12:14:00Z' },
        { ...view.moves[0]!, id: 'use-old', direction: 'out' as const, quantity: 1, at: '2026-08-05T12:14:00Z' },
        { ...view.moves[0]!, id: 'start', direction: 'in' as const, quantity: 3, at: '2026-08-01T00:00:00Z' },
      ],
    });
    render(<><MemoryRouter><HistoryPage inlineItemId="item-1" /></MemoryRouter></>);

    await screen.findByText('Stocked in 3 · starting stock');
    expect(screen.getAllByText('counted')).toHaveLength(1);
    expect(screen.getByText(/not counted/)).toBeInTheDocument();
  });

  it('uses Back to dismiss an inline correction before the pane', async () => {
    function Back() { const navigate = useNavigate(); return <button onClick={() => void navigate(-1)}>Browser Back</button>; }
    render(<><MemoryRouter initialEntries={['/history', { pathname: '/history', search: '?item=item-1', state: { fromList: true } }]} initialIndex={1}>
      <PaneHost><Back /><HistoryPage inlineItemId="item-1" /></PaneHost>
    </MemoryRouter></>);
    await screen.findByText('Used 1');
    fireEvent.click(screen.getByRole('button', { name: /Actions for Used 1/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Change quantity' }));
    expect(await screen.findByRole('dialog', { name: 'Change quantity' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Browser Back', hidden: true }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change quantity' })).not.toBeInTheDocument());
    expect(screen.getByText('Used 1')).toBeInTheDocument();
  });

  it('leads with pace and then the recent moves', async () => {
    renderHistory();

    expect(await screen.findByRole('heading', { name: 'Black Beans' })).toBeInTheDocument();
    expect(screen.getByText('15 oz cans')).toBeInTheDocument();
    expect(screen.getByText('2.7')).toBeInTheDocument();
    expect(screen.getByText('days between uses')).toBeInTheDocument();
    expect(screen.getByText('4 on hand')).toBeInTheDocument();
    expect(screen.getByText(/about 11 days left/)).toBeInTheDocument();
    expect(screen.queryByText(/previous 30 days/)).not.toBeInTheDocument();
    expect(screen.getByText('2 more covers 3 months at your pace.')).toBeInTheDocument();
    expect(screen.getByText('Used 1')).toBeInTheDocument();
    expect(screen.getByText('Stocked in 6')).toBeInTheDocument();
    expect(screen.getByLabelText('1 used')).toBeInTheDocument();
    expect(screen.getByLabelText('6 stocked in')).toBeInTheDocument();
  });

  it('filters the trail to stocked-in moves', async () => {
    renderHistory();
    await screen.findByText('Used 1');

    fireEvent.click(screen.getByRole('button', { name: 'Stocked in' }));

    expect(screen.queryByText('Used 1')).not.toBeInTheDocument();
    expect(screen.getByText('Stocked in 6')).toBeInTheDocument();
  });

  it('saves a corrected quantity and reloads the pace', async () => {
    const corrected = { ...view, pace: { ...view.pace, daysBetweenUses: 5.5 } };
    backend.on('PATCH', '/api/moves/move-out', () => { seedItem(corrected); return corrected; });
    renderHistory();
    await screen.findByText('Used 1');

    fireEvent.click(screen.getByRole('button', { name: /Actions for Used 1/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Change quantity' }));
    const field = screen.getByLabelText('How many units were actually used?');
    fireEvent.change(field, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save quantity' }));

    expect(await screen.findByText('5.5')).toBeInTheDocument();
    expect(moveRequests('PATCH').map((r) => r.body)).toEqual([{ quantity: 2 }]);
  });

  it('asks before undoing a move', async () => {
    const afterUndo = { ...view, moves: [view.moves[1]], onHand: 10, pace: { ...view.pace, daysBetweenUses: 4 } };
    backend.on('DELETE', '/api/moves/move-out', () => { seedItem(afterUndo); return afterUndo; });
    renderHistory();
    await screen.findByText('Used 1');

    fireEvent.click(screen.getByRole('button', { name: /Actions for Used 1/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this use' }));
    const dialog = screen.getByRole('dialog', { name: 'Undo this use?' });
    expect(within(dialog).getByText(/goes back on the shelf/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(moveRequests('DELETE')).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: /Actions for Used 1/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this use' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo this use' }));

    await waitFor(() => expect(screen.queryByText('Used 1')).not.toBeInTheDocument());
    expect(screen.getByText('10 on hand')).toBeInTheDocument();
    expect(moveRequests('DELETE').map((r) => r.path)).toEqual(['/api/moves/move-out']);
  });

  it('keeps undo on a backfill pair and does not offer a new count', async () => {
    const at = '2026-10-18T16:40:00.000Z';
    seedItem({
      ...view,
      onHand: 0,
      moves: [
        { id: 'move-backfill', direction: 'in', quantity: 1, at, source: 'backfill', productId: 'prod-1', productName: 'Black Beans' },
        { id: 'move-out-pair', direction: 'out', quantity: 1, at, source: 'scan', productId: 'prod-1', productName: 'Black Beans' },
      ],
    });
    backend.on('GET', undoPreviewPath('move-backfill'), previewEffect(true));
    renderHistory();
    expect(await screen.findByText(/Added when taking out/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Actions for Stocked in 1/ }));
    expect(screen.queryByRole('menuitem', { name: 'Change quantity' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this stock in' }));
    const added = screen.getByRole('dialog', { name: 'Undo "Add it and take it out"?' });
    expect(within(added).getByText('This removes both the add and the take-out for Black Beans, as if neither happened.')).toBeInTheDocument();
    await waitFor(() => expect(within(added).getByText('Black Beans will be hidden from your inventory again, since none are on hand.')).toBeVisible());
    expect(within(added).queryByText(/pace|history|leaves the shelf/)).not.toBeInTheDocument();
    expect(within(added).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    fireEvent.click(within(added).getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: /Actions for Used 1/ }));
    expect(screen.queryByRole('menuitem', { name: 'Change quantity' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this use' }));
    const used = screen.getByRole('dialog', { name: 'Undo "Add it and take it out"?' });
    expect(within(used).queryByText(/goes back on the shelf/)).not.toBeInTheDocument();
    await waitFor(() => expect(within(used).getByText('Black Beans will be hidden from your inventory again, since none are on hand.')).toBeVisible());
    expect(within(used).getByRole('button', { name: 'Undo' })).toBeEnabled();
    expect(previewRequests().map((r) => r.path)).toContain(undoPreviewPath('move-backfill'));
  });

  it.each([
    { name: 'true', settle: 'true', hide: true },
    { name: 'false', settle: 'false', hide: false },
    { name: 'loading', settle: 'loading', hide: false },
    { name: '404', settle: '404', hide: false },
    { name: '409', settle: '409', hide: false },
    { name: 'network error', settle: 'network', hide: false },
    { name: 'no matching effect', settle: 'other', hide: false },
  ])('shows the hide line only when the preview says the undo re-shelves ($name)', async ({ settle: outcome, hide }) => {
    const at = '2026-10-18T16:40:00.000Z';
    const preview = undoPreviewPath('move-backfill');
    if (outcome === 'loading') backend.on('GET', preview, () => new Promise(() => {}));
    if (outcome === '404') backend.on('GET', preview, jsonReply({ error: 'That move is no longer in the history.' }, 404));
    if (outcome === '409') backend.on('GET', preview, jsonReply({ error: '1 of these was already used. Undo that use first.' }, 409));
    if (outcome === 'network') backend.on('GET', preview, unreadablePreview);
    if (outcome === 'other') backend.on('GET', preview, previewEffect(true, 'move-other'));
    if (outcome === 'true') backend.on('GET', preview, previewEffect(true));
    if (outcome === 'false') backend.on('GET', preview, previewEffect(false));
    seedItem({
      ...view,
      onHand: 0,
      moves: [
        { id: 'move-backfill', direction: 'in', quantity: 1, at, source: 'backfill', productId: 'prod-1', productName: 'Black Beans' },
        { id: 'move-out-pair', direction: 'out', quantity: 1, at, source: 'scan', productId: 'prod-1', productName: 'Black Beans' },
      ],
    });
    renderHistory();
    fireEvent.click(await screen.findByRole('button', { name: /Actions for Stocked in 1/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this stock in' }));
    const dialog = screen.getByRole('dialog', { name: 'Undo "Add it and take it out"?' });
    expect(within(dialog).getByText(pairBody)).toBeInTheDocument();
    await waitFor(() => expect(previewRequests()).toHaveLength(1));
    if (outcome !== 'loading') await settle();
    if (hide) expect(within(dialog).getByText(hideLine)).toBeVisible();
    else expect(within(dialog).getByText(hideLine)).not.toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Undo' })).toBeEnabled();
    if (outcome === '404') expect(within(dialog).queryByText('That move is no longer in the history.')).not.toBeInTheDocument();
    if (outcome === '409') expect(within(dialog).queryByText('1 of these was already used. Undo that use first.')).not.toBeInTheDocument();
  });

  it('shows the history load error and does not preview an undo', async () => {
    seedItem(jsonReply({ error: 'Unable to load history.' }, 500));
    renderHistory();
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load history.');
    expect(screen.queryByRole('heading', { name: 'Black Beans' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Loading history')).not.toBeInTheDocument();
    expect(previewRequests()).toEqual([]);
  });

  it('retries a failed load with Try again, and keeps the message after a second failure', async () => {
    seedItem(jsonReply({ error: 'Unable to load history.' }, 500));
    renderHistory();
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load history.');
    const reads = () => backend.requests.filter((r) => r.method === 'GET' && r.path === ITEM_HISTORY).length;
    const before = reads();
    seedItem(jsonReply({ error: 'Unable to load history.' }, 500));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(reads()).toBe(before + 1));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load history.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();

    seedItem(view);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Black Beans' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('offers Go to Inventory on an empty product history and Go to the group on a group', async () => {
    seedItem({ ...view, moves: [] });
    backend.on('GET', '/api/groups/group-1/history', { ...view, kind: 'group', moves: [] });
    const first = renderHistory();
    expect(await screen.findByText(/No stock moves yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Inventory' })).toHaveAttribute('href', '/inventory');
    first.unmount();
    renderHistory('/groups/group-1/history');
    expect(await screen.findByText(/No stock moves yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the group' })).toHaveAttribute('href', '/groups/group-1');
  });

  it('clears a filter that matches nothing with Show all moves', async () => {
    seedItem({ ...view, moves: view.moves.filter((move) => move.direction === 'out') });
    renderHistory('/groups/group-1/history');
    backend.on('GET', '/api/groups/group-1/history', { ...view, kind: 'group', moves: view.moves.filter((move) => move.direction === 'out') });
    fireEvent.click(await screen.findByRole('button', { name: 'Stocked in' }));
    expect(await screen.findByText('No stocked-in moves in this list.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all moves' }));
    expect(screen.queryByText('No stocked-in moves in this list.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Recent' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not preview while the dialog is closed or for a normal move', async () => {
    renderHistory();
    await screen.findByText('Used 1');
    expect(previewRequests()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Actions for Used 1/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this use' }));
    expect(screen.getByRole('dialog', { name: 'Undo this use?' })).toBeInTheDocument();
    expect(previewRequests()).toEqual([]);
  });

  const gate = () => {
    let resolve: (value: unknown) => void = () => {};
    let reject: (reason: unknown) => void = () => {};
    const promise = new Promise((done, fail) => {
      resolve = done;
      reject = fail;
    });
    return { promise, resolve, reject };
  };

  const pairView = () => {
    const at = '2026-10-18T16:40:00.000Z';
    return {
      ...view,
      onHand: 0,
      moves: [
        { id: 'move-backfill', direction: 'in' as const, quantity: 1, at, source: 'backfill' as const, productId: 'prod-1', productName: 'Black Beans' },
        { id: 'move-out-pair', direction: 'out' as const, quantity: 1, at, source: 'scan' as const, productId: 'prod-1', productName: 'Black Beans' },
      ],
    };
  };

  const openPairUndo = async () => {
    fireEvent.click(await screen.findByRole('button', { name: /Actions for Stocked in 1/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this stock in' }));
    return screen.getByRole('dialog', { name: 'Undo "Add it and take it out"?' });
  };

  it.each([
    { name: 'reopening drops the previous true answer', order: 'settled-then-false' },
    { name: 'a slow earlier true loses to the later false', order: 'false-then-late-true' },
    { name: 'a 404 on reopen leaves the line out', order: 'settled-then-404' },
    { name: 'a 409 on reopen leaves the line out', order: 'settled-then-409' },
  ])('$name', async ({ order }) => {
    const first = gate();
    const second = gate();
    let calls = 0;
    backend.on('GET', undoPreviewPath('move-backfill'), () => {
      calls += 1;
      return calls === 1 ? first.promise : second.promise;
    });
    seedItem(pairView());
    renderHistory();
    const opened = await openPairUndo();
    expect(within(opened).getByText(hideLine)).not.toBeVisible();
    if (order !== 'false-then-late-true') {
      await act(async () => {
        first.resolve(previewEffect(true));
      });
      expect(within(opened).getByText(hideLine)).toBeVisible();
    }
    fireEvent.click(within(opened).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(previewRequests()).toHaveLength(1);

    const again = await openPairUndo();
    expect(within(again).getByText(hideLine)).not.toBeVisible();
    expect(within(again).getByRole('button', { name: 'Undo' })).toBeEnabled();
    if (order === 'settled-then-false' || order === 'false-then-late-true') {
      await act(async () => {
        second.resolve(previewEffect(false));
      });
    }
    if (order === 'settled-then-404') {
      await act(async () => {
        second.resolve(jsonReply({ error: 'That move is no longer in the history.' }, 404));
      });
    }
    if (order === 'settled-then-409') {
      await act(async () => {
        second.resolve(jsonReply({ error: '1 of these was already used. Undo that use first.' }, 409));
      });
    }
    expect(within(again).getByText(hideLine)).not.toBeVisible();
    expect(within(again).queryByText('That move is no longer in the history.')).not.toBeInTheDocument();
    expect(within(again).queryByText('1 of these was already used. Undo that use first.')).not.toBeInTheDocument();
    if (order === 'false-then-late-true') {
      await act(async () => {
        first.resolve(previewEffect(true));
      });
      expect(within(again).getByText(hideLine)).not.toBeVisible();
    }
    expect(previewRequests().map((r) => r.path)).toEqual([undoPreviewPath('move-backfill'), undoPreviewPath('move-backfill')]);
  });

  it('undoes the pair while the preview is still pending', async () => {
    const pending = gate();
    backend.on('GET', undoPreviewPath('move-backfill'), () => pending.promise);
    backend.on('DELETE', '/api/moves/move-backfill', pairView());
    seedItem(pairView());
    renderHistory();
    const dialog = await openPairUndo();
    expect(within(dialog).getByText('This removes both the add and the take-out for Black Beans, as if neither happened.')).toBeInTheDocument();
    expect(within(dialog).getByText('Black Beans will be hidden from your inventory again, since none are on hand.')).not.toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Undo' })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => expect(moveRequests('DELETE').map((r) => r.path)).toEqual(['/api/moves/move-backfill']));
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Undo "Add it and take it out"?' })).not.toBeInTheDocument());
    await act(async () => {
      pending.resolve(previewEffect(true));
    });
  });

  it('keeps the server order when the response lists the use first', async () => {
    const at = '2026-10-18T16:40:00.000Z';
    seedItem({
      ...view,
      moves: [
        { id: 'move-out-pair', direction: 'out', quantity: 1, at, source: 'scan', productId: 'prod-1', productName: 'Black Beans' },
        { id: 'move-backfill', direction: 'in', quantity: 1, at, source: 'backfill', productId: 'prod-1', productName: 'Black Beans' },
      ],
    });
    renderHistory();
    const rows = await screen.findAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('scan');
    expect(rows[1]).toHaveTextContent('Added when taking out');
  });

  it('shows the locked-count sentence when a save is refused', async () => {
    const sentence = "This was recorded with Add it and take it out, so its count can't be changed. Undo it instead.";
    backend.on('PATCH', '/api/moves/move-out', jsonReply({ error: sentence, code: 'backfill_locked' }, 409));
    renderHistory();
    await screen.findByText('Used 1');
    fireEvent.click(screen.getByRole('button', { name: /Actions for Used 1/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Change quantity' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save quantity' }));
    expect(await screen.findByText(sentence)).toBeInTheDocument();
  });

  it('says how many uses it has seen while the pace is not known yet', async () => {
    seedItem({
      ...view,
      onHand: 0,
      pace: { known: false, daysLeftKnown: false, usesSoFar: 2, usesNeeded: 3, sparkline: [] },
      reason: { kind: 'replace', buy: 1, onHand: 0, owed: 1, months: 3 },
      moves: [],
    });
    renderHistory();

    expect(await screen.findByText('Learning your pace: 2 of 3 uses')).toBeInTheDocument();
    expect(screen.getByText('Until your pace is known, what you use goes back on your list: 1 so far.')).toBeInTheDocument();
    expect(screen.getByText('None on hand')).toBeInTheDocument();
    expect(screen.getByText(/No stock moves yet/)).toBeInTheDocument();
  });

  it('loads a group history', async () => {
    renderHistory('/groups/group-1/history');

    expect(await screen.findByRole('heading', { name: 'Beans' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Group' })).toHaveAttribute('href', '/groups/group-1');
  });
});
