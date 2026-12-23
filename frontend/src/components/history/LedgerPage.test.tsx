import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nth } from '@stockbot/shared/indexed';
import { undoPreviewPath } from '@stockbot/shared/contract';
import type { LedgerMove } from '@stockbot/shared/types';
import { installFakeBackend, jsonReply, type FakeBackend } from '../../test/fakeBackend';
import { LedgerPage } from './LedgerPage';

const todayAt = new Date(2026, 9, 14, 15, 0, 0);
const earlierAt = new Date(2026, 9, 14, 8, 14, 0);
const yesterdayAt = new Date(2026, 9, 13, 18, 42, 0);

const moves: LedgerMove[] = [
  {
    id: 'move-milk',
    itemId: 'item-milk',
    direction: 'in',
    quantity: 2,
    at: todayAt.toISOString(),
    source: 'scan',
    productId: 'prod-milk',
    productName: 'Milk',
    imageUrl: 'https://images.example.com/milk.jpg',
  },
  {
    id: 'move-oats',
    itemId: 'item-oats',
    direction: 'in',
    quantity: 4,
    at: earlierAt.toISOString(),
    source: 'manual',
    productId: 'prod-oats',
    productName: 'Oats',
  },
  {
    id: 'move-peas',
    itemId: 'item-peas',
    direction: 'out',
    quantity: 1,
    at: yesterdayAt.toISOString(),
    source: 'scan',
    productId: 'prod-peas',
    productName: 'Chickpeas',
    groupId: 'group-legumes',
    groupName: 'Legumes',
  },
];

let backend: FakeBackend;
const seedLedger = (ledger: object) => backend.on('GET', '/api/history', ledger);
const previewRequests = () => backend.requests.filter((r) => r.path.endsWith('/preview'));
const moveRequests = (method: string) => backend.requests.filter((r) => r.method === method && r.path.startsWith('/api/moves/') && !r.path.endsWith('/preview'));

const renderLedger = () => render(
  <MemoryRouter>
    <LedgerPage />
  </MemoryRouter>,
);

describe('LedgerPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 14, 16, 0, 0));
    backend = installFakeBackend()
      .on('GET', '/api/history', { moves })
      .on('GET', /\/api\/moves\/.*\/preview$/, { effects: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists every move newest first, grouped by day, with photo, direction, and amount', async () => {
    renderLedger();

    expect(await screen.findByRole('heading', { name: 'History' })).toBeInTheDocument();
    const today = screen.getByRole('region', { name: 'Today' });
    const yesterday = screen.getByRole('region', { name: 'Yesterday' });
    expect(today.compareDocumentPosition(yesterday) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const todayRows = within(today).getAllByRole('listitem');
    expect(todayRows[0]).toHaveTextContent('Milk');
    expect(todayRows[0]).toHaveTextContent('Stocked in');
    expect(todayRows[0]).toHaveTextContent('+2');
    expect(todayRows[0]).toHaveTextContent('scan');
    expect(nth(todayRows, 0).querySelector('img')).toHaveAttribute('src', 'https://images.example.com/milk.jpg');
    expect(todayRows[1]).toHaveTextContent('Oats');
    expect(todayRows[1]).toHaveTextContent('by hand');

    const yesterdayRow = within(yesterday).getByRole('listitem');
    expect(yesterdayRow).toHaveTextContent('Chickpeas');
    expect(yesterdayRow).toHaveTextContent('Legumes');
    expect(yesterdayRow).toHaveTextContent('Used');
    expect(yesterdayRow).toHaveTextContent('−1');
  });

  it('filters by direction and by a product or group name', async () => {
    renderLedger();
    await screen.findByText('Chickpeas');

    fireEvent.click(screen.getByRole('button', { name: 'Used' }));
    await waitFor(() => expect(screen.queryByText('Milk')).not.toBeInTheDocument());
    expect(screen.getByText('Chickpeas')).toBeInTheDocument();
    expect(screen.queryByText('Oats')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search products or groups' }), {
      target: { value: 'legume' },
    });
    await waitFor(() => expect(screen.queryByText('Oats')).not.toBeInTheDocument());
    expect(screen.getByText('Chickpeas')).toBeInTheDocument();
    expect(screen.queryByText('Milk')).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search products or groups' }), {
      target: { value: 'oat' },
    });
    await waitFor(() => expect(screen.queryByText('Chickpeas')).not.toBeInTheDocument());
    expect(screen.getByText('Oats')).toBeInTheDocument();
  });

  it('never shows stock-ins under Used or the previous rows under a new search, and sends no request for either change',async () => {
    renderLedger();
    await screen.findByText('Chickpeas');
    const reads = () => backend.requests.filter((r) => r.method === 'GET' && r.path.startsWith('/api/history')).length;
    const before = reads();

    fireEvent.click(screen.getByRole('button', { name: 'Used' }));
    expect(screen.getByRole('button', { name: 'Used' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Milk')).not.toBeInTheDocument();
    expect(screen.queryByText('Oats')).not.toBeInTheDocument();
    expect(screen.getByText('Chickpeas')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search products or groups'), { target: { value: 'milk' } });
    expect(screen.queryByText('Chickpeas')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Search products or groups')).toHaveValue('milk');
    expect(reads()).toBe(before);
  });

  it('changes a quantity and undoes a move with the same actions as one product', async () => {
    backend.on('PATCH', '/api/moves/move-peas', {}).on('DELETE', '/api/moves/move-milk', {});
    renderLedger();
    await screen.findByText('Chickpeas');

    fireEvent.click(screen.getByRole('button', { name: /Actions for Chickpeas, 1 used/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Change quantity' }));
    const field = screen.getByLabelText('How many units were actually used?');
    fireEvent.change(field, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save quantity' }));
    await vi.waitFor(() => expect(moveRequests('PATCH').map((r) => r.body)).toEqual([{ quantity: 2 }]));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change quantity' })).not.toBeInTheDocument());

    expect(previewRequests()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Actions for Milk, 2 stocked in/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this stock in' }));
    const dialog = screen.getByRole('dialog', { name: 'Undo this stock in?' });
    expect(previewRequests()).toEqual([]);
    expect(within(dialog).getByText(/leave the shelf/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(moveRequests('DELETE')).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: /Actions for Milk, 2 stocked in/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this stock in' }));
    const confirm = await screen.findByRole('dialog', { name: 'Undo this stock in?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Undo stock in' }));
    await vi.waitFor(() => expect(moveRequests('DELETE').map((r) => r.path)).toEqual(['/api/moves/move-milk']));
  });

  it('charts the filtered moves, and leaves older moves in the list', async () => {
    const flourAt = new Date(2026, 8, 1, 11, 0, 0);
    seedLedger({
      moves: [
        { id: 'move-flour', direction: 'in', quantity: 9, at: flourAt.toISOString(), source: 'manual', productId: 'prod-flour', productName: 'Flour' },
        ...moves,
      ],
    });
    renderLedger();

    const trends = await screen.findByRole('button', { name: /^Usage trends/ });
    expect(trends).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('img', { name: /Last 30 days/ })).not.toBeInTheDocument();
    fireEvent.click(trends);
    const chart = await screen.findByRole('img', { name: 'Last 30 days. 6 units stocked in. 1 unit used.' });
    expect(chart.querySelectorAll('.pulse-hump')).toHaveLength(2); // SVG chart internal, no accessible equivalent
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Overlapping moves add together/)).toBeInTheDocument();
    expect(screen.getByText(/Height is the number of units/)).toBeInTheDocument();
    expect(screen.getByText('Flour')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '90 days' }));
    expect(screen.getByRole('img', { name: 'Last 90 days. 15 units stocked in. 1 unit used.' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    fireEvent.click(screen.getByRole('button', { name: 'Used' }));
    expect(await screen.findByRole('img', { name: 'Last 30 days. No units stocked in. 1 unit used.' })).toBeInTheDocument();
    expect(screen.queryByText('Flour')).not.toBeInTheDocument();
  });

  it('starts the chart at the opening stock in when that day is inside the range', async () => {
    const setupAt = new Date(2026, 9, 1, 12, 0, 0).toISOString();
    const since = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(2026, 9, 1, 12, 0, 0));
    seedLedger({
      setupAt,
      moves: [
        { id: 'move-rice', direction: 'in', quantity: 80, at: new Date(2026, 8, 20, 9, 0, 0).toISOString(), source: 'scan', productId: 'prod-rice', productName: 'Rice' },
        ...moves,
      ],
    });
    renderLedger();

    fireEvent.click(await screen.findByRole('button', { name: /^Usage trends/ }));
    expect(await screen.findByRole('img', { name: `Since ${since}. 6 units stocked in. 1 unit used.` })).toBeInTheDocument();
    expect(screen.getByText('The opening stock in is where this chart starts.')).toBeInTheDocument();
    expect(screen.getByText('6 stocked in')).toBeInTheDocument();
    expect(screen.getByText('1 used')).toBeInTheDocument();
    expect(screen.queryByText('80')).not.toBeInTheDocument();
    expect(screen.getByText('Rice')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    expect(screen.getByRole('img', { name: 'Last 7 days. 6 units stocked in. 1 unit used.' })).toBeInTheDocument();
    expect(screen.queryByText('The opening stock in is where this chart starts.')).not.toBeInTheDocument();
  });

  it('reads the day under a tap without scrolling or moving focus', async () => {
    const scroll = vi.fn();
    const originalScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    renderLedger();

    fireEvent.click(await screen.findByRole('button', { name: /^Usage trends/ }));
    await screen.findByRole('img', { name: /Last 30 days/ });
    const hit = document.querySelector('.pulse-hit'); // SVG chart hit target, no accessible equivalent
    if (!(hit instanceof HTMLElement)) throw new Error('chart hit target missing');
    expect(hit).not.toHaveAttribute('tabindex');
    hit.getBoundingClientRect = () => ({
      x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 140, width: 1000, height: 140, toJSON() { return {}; },
    });

    fireEvent.pointerMove(hit, { clientX: 1000, pointerType: 'mouse' });
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('6 stocked in');
    expect(tip).toHaveTextContent('0 used');
    expect(scroll).not.toHaveBeenCalled();

    fireEvent.pointerLeave(hit, { pointerType: 'mouse' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.pointerDown(hit, { clientX: 1000, clientY: 40, pointerType: 'touch', pointerId: 1 });
    fireEvent.pointerUp(hit, { clientX: 1000, clientY: 40, pointerType: 'touch', pointerId: 1 });
    fireEvent.pointerDown(hit, { clientX: 1000, clientY: 40, pointerType: 'touch', pointerId: 1 });
    fireEvent.pointerUp(hit, { clientX: 1000, clientY: 40, pointerType: 'touch', pointerId: 1 });
    expect(await screen.findByRole('tooltip')).toHaveTextContent('6 stocked in');
    expect(scroll).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(hit);
    Element.prototype.scrollIntoView = originalScroll;
  });

  it('says what to do when nothing has moved, and when a filter matches nothing', async () => {
    seedLedger({ moves: [] });
    renderLedger();
    expect(await screen.findByText(/No stock moves yet/)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Last 30 days/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Stocked in' }));
    expect(await screen.findByText('No stocked-in moves in this list.')).toBeInTheDocument();
  });

  it('does not offer a new count for a backfill use in the Used filter', async () => {
    const at = yesterdayAt.toISOString();
    const backfill = {
      id: 'move-bf',
      direction: 'in' as const,
      quantity: 1,
      at,
      source: 'backfill' as const,
      productId: 'prod-peas',
      productName: 'Chickpeas',
      groupName: 'Legumes',
    };
    const pairedUse = {
      id: 'move-use',
      direction: 'out' as const,
      quantity: 1,
      at,
      source: 'scan' as const,
      productId: 'prod-peas',
      productName: 'Chickpeas',
      groupName: 'Legumes',
    };
    const otherUse = {
      id: 'move-milk-out',
      direction: 'out' as const,
      quantity: 1,
      at,
      source: 'scan' as const,
      productId: 'prod-milk',
      productName: 'Milk',
    };
    seedLedger({ moves: [backfill, pairedUse, otherUse] });
    backend.on('GET', undoPreviewPath('move-bf'), {
      effects: [{
        itemId: 'item-peas',
        productId: 'prod-peas',
        name: 'Chickpeas',
        stockInMoveId: 'move-bf',
        stockOutMoveId: 'move-use',
        onHand: 0,
        reshelvesOnUndo: true,
      }],
    });
    renderLedger();
    await screen.findAllByText('Chickpeas');
    fireEvent.click(screen.getByRole('button', { name: 'Used' }));
    await waitFor(() => expect(screen.getAllByText('Chickpeas')).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: /Actions for Chickpeas, 1 used/ }));
    expect(screen.queryByRole('menuitem', { name: 'Change quantity' })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Undo this use' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this use' }));
    const dialog = screen.getByRole('dialog', { name: 'Undo "Add it and take it out"?' });
    expect(within(dialog).getByText('This removes both the add and the take-out for Chickpeas, as if neither happened.')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByText('Chickpeas will be hidden from your inventory again, since none are on hand.')).toBeVisible());
    expect(within(dialog).queryByText(/pace|history|goes back on the shelf/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Undo' })).toBeEnabled();
    expect(previewRequests().map((r) => r.path)).toContain(undoPreviewPath('move-bf'));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: /Actions for Milk, 1 used/ }));
    expect(screen.getByRole('menuitem', { name: 'Change quantity' })).toBeInTheDocument();
  });

  it('leaves the hide line out when the preview says the undo does not re-shelve', async () => {
    const at = yesterdayAt.toISOString();
    backend.on('GET', undoPreviewPath('move-bf'), {
      effects: [{
        itemId: 'item-peas',
        productId: 'prod-peas',
        name: 'Chickpeas',
        stockInMoveId: 'move-bf',
        stockOutMoveId: 'move-use',
        onHand: 0,
        reshelvesOnUndo: false,
      }],
    });
    seedLedger({
      moves: [
        { id: 'move-bf', direction: 'in', quantity: 1, at, source: 'backfill', productId: 'prod-peas', productName: 'Chickpeas' },
        { id: 'move-use', direction: 'out', quantity: 1, at, source: 'scan', productId: 'prod-peas', productName: 'Chickpeas' },
      ],
    });
    renderLedger();
    fireEvent.click(await screen.findByRole('button', { name: /Actions for Chickpeas, 1 stocked in/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Undo this stock in' }));
    const dialog = screen.getByRole('dialog', { name: 'Undo "Add it and take it out"?' });
    expect(within(dialog).getByText('This removes both the add and the take-out for Chickpeas, as if neither happened.')).toBeInTheDocument();
    await waitFor(() => expect(previewRequests().map((r) => r.path)).toContain(undoPreviewPath('move-bf')));
    expect(within(dialog).getByText('Chickpeas will be hidden from your inventory again, since none are on hand.')).not.toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  it('keeps the server order when the response lists the use first', async () => {
    const at = todayAt.toISOString();
    seedLedger({
      moves: [
        { id: 'out', direction: 'out', quantity: 1, at, source: 'scan', productId: 'p', productName: 'Cream' },
        { id: 'in', direction: 'in', quantity: 1, at, source: 'backfill', productId: 'p', productName: 'Cream' },
      ],
    });
    renderLedger();
    const rows = await screen.findAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('scan');
    expect(rows[1]).toHaveTextContent('Added when taking out');
  });

  it('shows the history load error instead of an empty ledger', async () => {
    seedLedger(jsonReply({ error: 'Unable to load history.' }, 500));
    renderLedger();
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load history.');
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    expect(screen.queryByText(/No stock moves yet/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Loading history')).not.toBeInTheDocument();
    expect(previewRequests()).toEqual([]);
  });

  it('retries a failed ledger load with Try again and keeps the search text', async () => {
    seedLedger(jsonReply({ error: 'Unable to load history.' }, 500));
    renderLedger();
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load history.');
    fireEvent.change(screen.getByLabelText('Search products or groups'), { target: { value: 'chick' } });
    const reads = () => backend.requests.filter((r) => r.method === 'GET' && r.path === '/api/history').length;
    const before = reads();
    seedLedger(jsonReply({ error: 'Unable to load history.' }, 500));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load history.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByLabelText('Search products or groups')).toHaveValue('chick');

    backend.on('GET', '/api/history', { moves: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No moves match that search.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers Go to Inventory on an empty ledger and Clear search when a search matches nothing', async () => {
    seedLedger({ moves: [] });
    renderLedger();
    expect(await screen.findByText(/No stock moves yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Inventory' })).toHaveAttribute('href', '/inventory');
    fireEvent.change(screen.getByLabelText('Search products or groups'), { target: { value: 'zzz' } });
    expect(screen.getByText('No moves match that search.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Go to Inventory' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByLabelText('Search products or groups')).toHaveValue('');
    expect(screen.getByText(/No stock moves yet/)).toBeInTheDocument();
  });

  it('clears a direction filter that matches nothing with Show all moves', async () => {
    seedLedger({ moves: [] });
    renderLedger();
    await screen.findByText(/No stock moves yet/);
    fireEvent.click(screen.getByRole('button', { name: 'Used' }));
    expect(screen.getByText('No uses in this list.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all moves' }));
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the loaded ledger visible when a refresh fails', async () => {
    renderLedger();
    await screen.findByText('Chickpeas');
    seedLedger(jsonReply({ error: 'Unable to load history.' }, 500));
    window.dispatchEvent(new Event('stockbot:item-changed'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load history.');
    expect(screen.getByText('Chickpeas')).toBeInTheDocument();
  });
});
