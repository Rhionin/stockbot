import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ToastHost } from '@stockbot/ui/primitives';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { krogerAppAskAdminConnect } from '@stockbot/shared/krogerAppCopy';
import {
  STUCK_ROW_LABEL,
  UNNAMED_PRODUCT_NAME,
  askAdminReconnect,
} from '@stockbot/shared/listCopy';
import type {
  NeedsAttention,
  NeedsAttentionFix,
  NeedsAttentionReason,
  OffListRow,
  ShoppingListStatusEntry,
  ShoppingListStatusResponse,
} from '@stockbot/shared/types';
import { nth } from '@stockbot/shared/indexed';
import { NeedsAttentionSection } from './NeedsAttentionSection';
import { NO_BARCODE_BUTTON } from './shoppingCopy';

const ctx = { store: 'Kroger', storePossessive: "Kroger's" };

const noTarget = { entryId: null, itemId: null, groupId: null, productId: null, providerId: null };

const connectFix = (allowed: boolean): NeedsAttentionFix => ({
  code: 'connect_store',
  allowed,
  who: allowed ? null : { role: 'owner' },
  target: { ...noTarget, providerId: 'kroger' },
});

const noneFix: NeedsAttentionFix = { code: 'none', allowed: false, who: null, target: noTarget };

const attention = (
  reason: NeedsAttentionReason,
  fix: NeedsAttentionFix,
  extra: { detail?: string; stuck?: boolean } = {},
): NeedsAttention => ({ reason, others: [], fix, stuck: false, ...extra });

const line = (lineKey: string, name: string, needsAttention: NeedsAttention | null): ShoppingListStatusEntry =>
  ({ lineKey, name, needsAttention, storeId: 'st-1' }) as unknown as ShoppingListStatusEntry;

const offRow = (id: string, name: string, needsAttention: NeedsAttention): OffListRow =>
  ({ id, name, offListReason: 'not_planned', quantity: 0, sent: 0, storeId: 'st-1', canSendToCart: false, needsAttention });

const statusOf = (
  items: ShoppingListStatusEntry[],
  extra: Partial<ShoppingListStatusResponse> = {},
  offList: OffListRow[] = [],
): ShoppingListStatusResponse => {
  const rows = [
    ...items.map((item) => ({ key: item.lineKey ?? item.id, na: item.needsAttention })),
    ...offList.map((row) => ({ key: row.id, na: row.needsAttention })),
  ];
  const groups = new Map<string, { reason: NeedsAttentionReason; detail?: string; count: number; stuck: number; rowKeys: string[] }>();
  for (const { key, na } of rows) {
    if (na === null) continue;
    const id = `${na.reason}:${na.detail ?? ''}`;
    const group = groups.get(id) ?? { reason: na.reason, detail: na.detail, count: 0, stuck: 0, rowKeys: [] };
    group.count += 1;
    group.stuck += na.stuck ? 1 : 0;
    group.rowKeys.push(key);
    groups.set(id, group);
  }
  return {
    cursor: 'c1',
    stores: [],
    listStale: false,
    items,
    offList,
    attentionGroups: [...groups.values()],
    lastTripEndedAt: null,
    lastTripEndedBy: null,
    storeDisabled: null,
    cart: {},
    ...extra,
  };
};

const renderSection = (status: ShoppingListStatusResponse | null, onChanged: () => void = () => undefined) =>
  render(
    <MemoryRouter>
      <NeedsAttentionSection status={status} storeCtx={ctx} onChanged={onChanged} />
    </MemoryRouter>,
  );

const jsonResponse = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Needs attention section', () => {
  it('shows nothing when no row is flagged and no store is turned off', () => {
    renderSection(statusOf([line('a', 'Oats', null)]));
    expect(screen.queryByRole('heading', { name: /needs attention/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Oats')).not.toBeInTheDocument();
  });

  it('shows nothing, and does not crash, when rows leave out needsAttention', () => {
    const bare = { lineKey: 'a', name: 'Oats', storeId: 'st-1' } as unknown as ShoppingListStatusEntry;
    const bareOff = { id: 'b', name: 'Tea', offListReason: 'zero_for_trip', sent: 0, storeId: 'st-1', canSendToCart: false } as unknown as OffListRow;
    renderSection(statusOf([], { items: [bare], offList: [bareOff], attentionGroups: [] }));
    expect(screen.queryByRole('heading', { name: /needs attention/i })).not.toBeInTheDocument();
  });

  it('shows nothing before the status has loaded', () => {
    renderSection(null);
    expect(screen.queryByRole('heading', { name: /needs attention/i })).not.toBeInTheDocument();
  });

  it('lets an owner connect an account that was never connected', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    const fetchMock = vi.fn((_url: string) => jsonResponse({ authorizationUrl: 'https://api.kroger.com/oauth?state=abc' }));
    vi.stubGlobal('fetch', fetchMock);
    renderSection(statusOf([line('a', 'Oats', attention('not_connected', connectFix(true)))]));
    const button = screen.getByRole('button', { name: 'Connect your Kroger account' });
    expect(button).toHaveTextContent('Connect Kroger');
    expect(screen.queryByRole('button', { name: /reconnect/i })).not.toBeInTheDocument();
    fireEvent.click(button);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://api.kroger.com/oauth?state=abc'));
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/providers/kroger/authorize');
  });

  it('lets an owner reconnect an expired login', () => {
    renderSection(statusOf([line('a', 'Oats', attention('reconnect_required', connectFix(true)))]));
    expect(screen.getByRole('button', { name: 'Reconnect Kroger' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^connect/i })).not.toBeInTheDocument();
    expect(screen.getByText("1 item can't be sent until your Kroger account is reconnected.")).toBeInTheDocument();
  });

  it('tells a member to ask a household admin to connect, with no button', () => {
    renderSection(statusOf([line('a', 'Oats', attention('not_connected', connectFix(false)))]));
    expect(screen.getByText(krogerAppAskAdminConnect(ctx))).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('tells a member to ask a household admin to reconnect, with no button', () => {
    renderSection(statusOf([line('a', 'Oats', attention('reconnect_required', connectFix(false)))]));
    expect(screen.getByText(askAdminReconnect(ctx))).toBeInTheDocument();
    expect(screen.queryByText(krogerAppAskAdminConnect(ctx))).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows one connection heading with the count and every item name', () => {
    renderSection(statusOf([
      line('a', 'Oats', attention('not_connected', connectFix(true))),
      line('b', 'Milk', attention('not_connected', connectFix(true))),
      line('c', 'Rice', attention('not_connected', connectFix(true))),
    ]));
    expect(screen.getByRole('heading', { name: 'Needs attention (3)' })).toBeInTheDocument();
    expect(screen.getAllByText("3 items can't be sent until your Kroger account is connected.")).toHaveLength(1);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    const names = within(screen.getByRole('list')).getAllByRole('listitem').map((item) => item.textContent);
    expect(names).toEqual(['Milk', 'Oats', 'Rice']);
  });

  it('groups rows under a short heading per reason, with the count, instead of a sentence per item', () => {
    renderSection(statusOf([
      line('a', 'Oats', attention('send_failed', noneFix, { detail: 'batch_rejected' })),
      line('b', 'Milk', attention('send_failed', noneFix, { detail: 'api_error' })),
      line('c', 'Rice', attention('send_failed', noneFix, { detail: 'request_incomplete' })),
      line('d', 'Salt', attention('send_failed', noneFix, { detail: 'something_new' })),
      line('e', 'Tea', attention('no_barcode', noneFix, { detail: 'no_upc' })),
      line('f', 'Jam', attention('no_store_match', noneFix, { detail: 'no_match' })),
    ]));
    expect(screen.getByRole('group', { name: "Kroger didn't accept (1)" })).toHaveTextContent('Oats');
    // api_error and an unknown code are both a plain failed send, so one group lists both
    const generic = screen.getByRole('group', { name: "Didn't send (2)" });
    expect(within(generic).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Milk', 'Salt']);
    expect(screen.getByRole('group', { name: 'Send again to finish (1)' })).toHaveTextContent('Rice');
    expect(screen.getByRole('group', { name: 'No barcode (1)' })).toHaveTextContent('Tea');
    expect(screen.getByRole('group', { name: 'Not found at Kroger (1)' })).toHaveTextContent('Jam');
    // The per-item sentences are gone; the heading says it once.
    expect(screen.queryByText('No barcode saved for this item')).not.toBeInTheDocument();
  });

  it('records "It\'s in my cart" for an unsure send and refetches the list', async () => {
    const onChanged = vi.fn();
    const fetchMock = vi.fn(() => jsonResponse({ entryId: 'entry-7' }));
    vi.stubGlobal('fetch', fetchMock);
    const unsure = attention('send_unsure', {
      code: 'resolve_unknown',
      allowed: true,
      who: null,
      target: { ...noTarget, entryId: 'entry-7', providerId: 'kroger' },
    }, { detail: 'request_incomplete' });
    renderSection(statusOf([line('a', 'Oats', unsure)]), onChanged);
    expect(screen.getByText('Check your Kroger cart (1)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: "It's in my cart: Oats" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/api/shopping-list/items/entry-7/unknown-resolution');
    expect(JSON.parse(String(init.body))).toEqual({ provider: 'kroger', reachedProvider: true });
  });

  it('records "It\'s not" as not reached and keeps each unsure item on its own answer', async () => {
    const fetchMock = vi.fn(() => jsonResponse({ entryId: 'entry-8' }));
    vi.stubGlobal('fetch', fetchMock);
    const unsure = (entryId: string) => attention('send_unsure', {
      code: 'resolve_unknown',
      allowed: true,
      who: null,
      target: { ...noTarget, entryId, providerId: 'kroger' },
    });
    renderSection(statusOf([line('a', 'Oats', unsure('entry-7')), line('b', 'Milk', unsure('entry-8'))]));
    // Both unsure items sit under one heading, each with its own answers.
    const group = screen.getByRole('group', { name: 'Check your Kroger cart (2)' });
    expect(within(group).getAllByRole('button', { name: /^It's not:/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: "It's not: Milk" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/items/entry-8/unknown-resolution');
    expect(JSON.parse(String(init.body))).toEqual({ provider: 'kroger', reachedProvider: false });
  });

  it('says so when an answer could not be saved and leaves the answer buttons in place', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 500 }))));
    const onChanged = vi.fn();
    const unsure = attention('send_unsure', {
      code: 'resolve_unknown',
      allowed: true,
      who: null,
      target: { ...noTarget, entryId: 'entry-7', providerId: 'kroger' },
    });
    renderSection(statusOf([line('a', 'Oats', unsure)]), onChanged);
    fireEvent.click(screen.getByRole('button', { name: "It's in my cart: Oats" }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save that. Try again.");
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: "It's not: Oats" })).toBeInTheDocument();
  });

  it('marks stuck rows and counts them in the group heading', () => {
    renderSection(statusOf([
      line('a', 'Oats', attention('not_connected', connectFix(true), { stuck: true })),
      line('b', 'Milk', attention('not_connected', connectFix(true))),
      line('c', 'Tea', attention('no_barcode', noneFix, { detail: 'no_upc', stuck: true })),
    ]));
    expect(screen.getByText(
      "2 items can't be sent until your Kroger account is connected · 1 still not fixed after your last shopping trip.",
    )).toBeInTheDocument();
    expect(screen.getByText(
      'No barcode (1) · 1 still not fixed after your last shopping trip.',
    )).toBeInTheDocument();
    expect(screen.getAllByText(STUCK_ROW_LABEL)).toHaveLength(2);
    const milk = screen.getByText('Milk').closest('li') as HTMLElement;
    expect(within(milk).queryByText(STUCK_ROW_LABEL)).not.toBeInTheDocument();
  });

  it('adds the stuck count after a reason heading', () => {
    renderSection(statusOf([line('a', 'Oats', attention('probable_miss', noneFix, { stuck: true }))]));
    expect(screen.getByText('Needs a look (1) · 1 still not fixed after your last shopping trip.')).toBeInTheDocument();
  });

  it('reads the heading, then the item name and its stuck label, then its answers', () => {
    const unsure = attention('send_unsure', {
      code: 'resolve_unknown',
      allowed: true,
      who: null,
      target: { ...noTarget, entryId: 'entry-7', providerId: 'kroger' },
    }, { stuck: true });
    renderSection(statusOf([line('a', 'Oats', unsure)]));
    const before = (first: HTMLElement, second: HTMLElement) =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    const heading = screen.getByText('Check your Kroger cart (1) · 1 still not fixed after your last shopping trip.');
    const name = screen.getByText('Oats');
    const label = screen.getByText(STUCK_ROW_LABEL);
    const answer = screen.getByRole('button', { name: "It's in my cart: Oats" });
    expect(before(heading, name)).toBe(true);
    expect(before(name, label)).toBe(true);
    expect(before(label, answer)).toBe(true);
  });

  it('leads a connection block with its heading and action, then lists the item names', () => {
    const follows = (first: HTMLElement, second: HTMLElement) =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    const { unmount } = renderSection(statusOf([line('a', 'Oats', attention('not_connected', connectFix(true)))]));
    const heading = screen.getByText("1 item can't be sent until your Kroger account is connected.");
    expect(follows(heading, screen.getByRole('button', { name: 'Connect your Kroger account' }))).toBe(true);
    expect(follows(screen.getByRole('button', { name: 'Connect your Kroger account' }), screen.getByText('Oats'))).toBe(true);
    unmount();
    renderSection(statusOf([line('a', 'Oats', attention('not_connected', connectFix(false)))]));
    expect(follows(screen.getByText("1 item can't be sent until your Kroger account is connected."), screen.getByText(krogerAppAskAdminConnect(ctx)))).toBe(true);
    expect(follows(screen.getByText(krogerAppAskAdminConnect(ctx)), screen.getByText('Oats'))).toBe(true);
  });

  it('puts stuck problems ahead of the connection group', () => {
    renderSection(statusOf([
      line('a', 'Oats', attention('not_connected', connectFix(true))),
      line('c', 'Tea', attention('no_barcode', noneFix, { detail: 'no_upc', stuck: true })),
    ]));
    const blocks = screen.getAllByRole('group');
    expect(blocks[0]).toHaveTextContent('Tea');
    expect(blocks[1]).toHaveTextContent('Oats');
  });

  it('puts the connection group first, then sends, then what the planner left off', () => {
    const group: NeedsAttention = attention('not_planned', {
      code: 'none', allowed: false, who: null, target: { ...noTarget, groupId: 'g-1' },
    }, { detail: 'no_product_picked' });
    renderSection(statusOf([
      line('a', 'Oats', attention('send_failed', noneFix, { detail: 'api_error' })),
      line('b', 'Milk', attention('not_connected', connectFix(true))),
    ], {}, [offRow('group:g-1', 'Snacks', group)]));
    const blocks = screen.getAllByRole('group').map((block) => block.textContent);
    expect(blocks[0]).toContain('Milk');
    expect(blocks[1]).toContain('Oats');
    expect(blocks[2]).toContain('Snacks');
  });

  it('links a group the planner left off to its page', () => {
    const group: NeedsAttention = attention('not_planned', {
      code: 'none', allowed: false, who: null, target: { ...noTarget, groupId: 'g-1' },
    }, { detail: 'no_product_picked' });
    renderSection(statusOf([], {}, [offRow('group:g-1', 'Snacks', group)]));
    expect(screen.getByRole('link', { name: 'Open group settings › Snacks' })).toHaveAttribute('href', '/groups/g-1');
  });

  it('shows a product with no name as "A product with no name" instead of dropping it', () => {
    renderSection(statusOf([line('a', '', attention('no_barcode', noneFix, { detail: 'no_upc' }))]));
    expect(screen.getByRole('heading', { name: 'Needs attention (1)' })).toBeInTheDocument();
    expect(screen.getByText(UNNAMED_PRODUCT_NAME)).toBeInTheDocument();
  });

  it('shows a fallback heading for a reserved or unknown reason and keeps the row', () => {
    renderSection(statusOf([
      line('a', 'Oats', attention('probable_miss', noneFix)),
      line('b', 'Milk', attention('brand_new_reason' as NeedsAttentionReason, noneFix)),
    ]));
    expect(screen.getByRole('heading', { name: 'Needs attention (2)' })).toBeInTheDocument();
    const block = screen.getByRole('group', { name: 'Needs a look (2)' });
    expect(within(block).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Milk', 'Oats']);
  });

  it('shows the turned-off notice above flagged rows and hides Connect and Reconnect', () => {
    renderSection(statusOf(
      [line('a', 'Oats', attention('send_failed', noneFix, { detail: 'api_error' }))],
      { storeDisabled: { providerId: 'kroger' } },
    ));
    expect(screen.getByText('Sending to Kroger is turned off for now. Connect and Reconnect are hidden.')).toBeInTheDocument();
    expect(screen.getByText('Oats')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers no Connect while the store is turned off, even for an owner', () => {
    renderSection(statusOf(
      [line('a', 'Oats', attention('not_connected', connectFix(true)))],
      { storeDisabled: { providerId: 'kroger' } },
    ));
    expect(screen.getByText('Sending to Kroger is turned off for now. Connect and Reconnect are hidden.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows only the turned-off notice when nothing is flagged', () => {
    renderSection(statusOf([line('a', 'Oats', null)], { storeDisabled: { providerId: 'kroger' } }));
    expect(screen.getByText('Sending to Kroger is turned off for now. Connect and Reconnect are hidden.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /needs attention/i })).not.toBeInTheDocument();
  });

  it('shows a row the server flagged even when no attention group lists it', () => {
    renderSection(statusOf([line('a', 'Oats', attention('no_barcode', noneFix, { detail: 'no_upc' }))], { attentionGroups: [] }));
    expect(screen.getByText('Oats')).toBeInTheDocument();
  });

  it('uses store-less wording when no store is named', () => {
    render(
      <MemoryRouter>
        <NeedsAttentionSection
          status={statusOf([line('a', 'Oats', attention('not_connected', connectFix(true)))])}
          storeCtx={{ store: 'your store', storePossessive: "your store's" }}
          onChanged={() => undefined}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("1 item can't be sent until your store account is connected.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect your store account' })).toBeInTheDocument();
  });

  describe("marking an item as having no barcode", () => {
    const beefTarget = { ...noTarget, itemId: 'item-beef' };
    const noBarcode = (itemId: string) =>
      attention('no_barcode', { ...noneFix, target: { ...noTarget, itemId } }, { detail: 'no_upc' });
    const products: Record<string, string> = { 'item-beef': 'prod-beef', 'item-tea': 'prod-tea' };
    const renderMarkable = (status: ShoppingListStatusResponse, onChanged: () => void = () => undefined) =>
      render(
        <MemoryRouter>
          <ToastHost />
          <NeedsAttentionSection status={status} storeCtx={ctx} onChanged={onChanged} productIdForItem={(id) => products[id]} />
        </MemoryRouter>,
      );
    const stubProductApi = (put: (call: number) => Promise<Response>) => {
      const bodies: unknown[] = [];
      const fetchMock = vi.fn((url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          bodies.push({ url, body: JSON.parse(String(init.body)) as unknown });
          return put(bodies.length);
        }
        return jsonResponse({
          id: 'prod-beef', name: 'Ground beef', category: 'Meat', unitOfMeasure: 'lb bag', createdAt: '2026-03-20T10:00:00Z', noBarcode: false,
        });
      });
      vi.stubGlobal('fetch', fetchMock);
      return bodies;
    };

    it('marks the product from the row and refreshes the list, keeping its name, category and unit', async () => {
      const bodies = stubProductApi(() => jsonResponse({ id: 'prod-beef', name: 'Ground beef', category: 'Meat' }));
      const onChanged = vi.fn();
      renderMarkable(statusOf([line('a', 'Ground beef', noBarcode('item-beef'))]), onChanged);
      fireEvent.click(screen.getByRole('button', { name: "Ground beef doesn't have a barcode" }));
      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
      expect(bodies).toEqual([{
        url: expect.stringContaining('/api/products/prod-beef') as unknown,
        body: { name: 'Ground beef', category: 'Meat', unitOfMeasure: 'lb bag', noBarcode: true },
      }]);
    });

    it('offers an undo that clears the mark again and refreshes the list', async () => {
      const bodies = stubProductApi(() => jsonResponse({ id: 'prod-beef', name: 'Ground beef', category: 'Meat' }));
      const onChanged = vi.fn();
      renderMarkable(statusOf([line('a', 'Ground beef', noBarcode('item-beef'))]), onChanged);
      fireEvent.click(screen.getByRole('button', { name: "Ground beef doesn't have a barcode" }));
      fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
      expect(bodies.map((call) => (call as { body: { noBarcode: boolean } }).body.noBarcode)).toEqual([true, false]);
    });

    it('says how to turn the mark off on the item when the undo fails', async () => {
      stubProductApi((call) => call === 1
        ? jsonResponse({ id: 'prod-beef', name: 'Ground beef', category: 'Meat' })
        : Promise.resolve(new Response(JSON.stringify({ error: 'nope' }), { status: 400, headers: { 'Content-Type': 'application/json' } })));
      const onChanged = vi.fn();
      renderMarkable(statusOf([line('a', 'Ground beef', noBarcode('item-beef'))]), onChanged);
      fireEvent.click(screen.getByRole('button', { name: "Ground beef doesn't have a barcode" }));
      fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      expect(await screen.findByText(/Couldn't undo/)).toBeInTheDocument();
      expect(onChanged).toHaveBeenCalledTimes(1);
    });

    it('puts each button on its own item\'s row, next to the name', () => {
      renderMarkable(statusOf([
        line('a', 'Ground beef', noBarcode('item-beef')),
        line('b', 'Tea', noBarcode('item-tea')),
      ]));
      const rows = screen.getAllByRole('listitem');
      expect(within(nth(rows, 0)).getByText('Ground beef')).toBeInTheDocument();
      expect(within(nth(rows, 0)).getByRole('button', { name: "Ground beef doesn't have a barcode" })).toHaveTextContent(NO_BARCODE_BUTTON);
      expect(within(nth(rows, 1)).getByRole('button', { name: "Tea doesn't have a barcode" })).toBeInTheDocument();
    });

    it('gives each flagged item its own button', () => {
      renderMarkable(statusOf([
        line('a', 'Ground beef', noBarcode('item-beef')),
        line('b', 'Tea', noBarcode('item-tea')),
      ]));
      const block = screen.getByRole('group', { name: /barcode/i });
      expect(within(block).getByRole('button', { name: "Ground beef doesn't have a barcode" })).toBeInTheDocument();
      expect(within(block).getByRole('button', { name: "Tea doesn't have a barcode" })).toBeInTheDocument();
    });

    it('offers no barcode button for rows flagged for other reasons', () => {
      renderMarkable(statusOf([line('a', 'Ground beef', attention('no_store_match', { ...noneFix, target: beefTarget }))]));
      expect(screen.queryByRole('button', { name: /doesn't have a barcode/ })).not.toBeInTheDocument();
    });

    it('offers no barcode button when the product behind the row is unknown', () => {
      renderMarkable(statusOf([line('a', 'Mystery', noBarcode('item-unknown'))]));
      expect(screen.getByText('Mystery')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /doesn't have a barcode/ })).not.toBeInTheDocument();
    });

    it('says so on the row when the save fails, and leaves the list as it was', async () => {
      stubProductApi(() => Promise.resolve(new Response(JSON.stringify({ error: 'Only owners can change products.' }), {
        status: 403, headers: { 'Content-Type': 'application/json' },
      })));
      const onChanged = vi.fn();
      renderMarkable(statusOf([line('a', 'Ground beef', noBarcode('item-beef'))]), onChanged);
      fireEvent.click(screen.getByRole('button', { name: "Ground beef doesn't have a barcode" }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(onChanged).not.toHaveBeenCalled();
    });
  });
});
