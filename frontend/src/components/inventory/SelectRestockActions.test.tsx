import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToastHost } from '@stockbot/ui/primitives';
import { showUndo } from '../restock/undo';
import type { RestockItem } from '../../restock/types';
import { SelectRestockActions } from './SelectRestockActions';

vi.mock('../restock/undo', () => ({ showUndo: vi.fn() }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const restockItem = (id: string, name: string, extra: Partial<RestockItem> = {}): RestockItem => ({
  itemId: `item-${id}`, productId: id, name, unit: 'each', target: { kind: 'months', value: 3 },
  level: 'household', sourceLabel: '', valueLabel: '', rowSource: '', chain: [], categories: [], setLabel: '', ...extra,
});

const setup = (onDone = () => {}, onChanged = () => {}) => {
  const byProduct = new Map([
    ['a', restockItem('a', 'Rice')],
    ['b', restockItem('b', 'Beans')],
  ]);
  render(
    <SelectRestockActions
      productIds={['a', 'b']}
      restockByProduct={byProduct}
      productNames={new Map()}
      onDone={onDone}
      onChanged={onChanged}
    />,
  );
};

describe('SelectRestockActions', () => {
  it('saves one target on every selected product', async () => {
    const puts: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      puts.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return Promise.resolve(json({}));
    }));
    const onDone = vi.fn();
    setup(onDone);
    fireEvent.click(screen.getByRole('button', { name: 'Set restock target for these 2' }));
    expect(await screen.findByText('Restock target for these 2 products')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(puts.map((p) => p.url)).toEqual(['/api/restock/items/item-a', '/api/restock/items/item-b']);
    expect(puts.every((p) => JSON.stringify(p.body) === JSON.stringify({ kind: 'months', value: 3 }))).toBe(true);
  });

  it("sets 0 for Don't restock and names products that failed", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      if (String(input).endsWith('item-b')) return Promise.resolve(json({ error: 'nope' }, 400));
      return Promise.resolve(json({}));
    }));
    const onDone = vi.fn();
    const onChanged = vi.fn();
    setup(onDone, onChanged);
    fireEvent.click(screen.getByRole('button', { name: "Don't restock these 2" }));
    expect(await screen.findByText("Couldn't set a target for Beans.")).toBeInTheDocument();
    expect(bodies[0]).toEqual({ kind: 'months', value: 0 });
    expect(onDone).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
  });

  it('shows both bulk buttons busy and sends one batch of writes while a batch runs', async () => {
    const writes: string[] = [];
    const releases: Array<() => void> = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      writes.push(String(input));
      return new Promise<Response>((resolve) => { releases.push(() => resolve(json({}))); });
    }));
    const onDone = vi.fn();
    setup(onDone);
    const dont = screen.getByRole('button', { name: "Don't restock these 2" });
    const set = screen.getByRole('button', { name: 'Set restock target for these 2' });
    fireEvent.click(dont);
    await waitFor(() => expect(dont).toHaveAttribute('data-loading'));
    expect(dont).toBeDisabled();
    expect(set).toBeDisabled();
    fireEvent.click(dont);
    fireEvent.click(set);
    expect(screen.queryByText('Restock target for these 2 products')).not.toBeInTheDocument();
    expect(writes).toEqual(['/api/restock/items/item-a']);

    releases[0]?.();
    await waitFor(() => expect(writes).toHaveLength(2));
    releases[1]?.();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(writes).toEqual(['/api/restock/items/item-a', '/api/restock/items/item-b']);
    await waitFor(() => expect(dont).not.toHaveAttribute('data-loading'));
  });

  describe('Undo', () => {
    const calls: { method: string; url: string; body: unknown }[] = [];
    const run = async (failUrl?: string) => {
      calls.length = 0;
      vi.mocked(showUndo).mockClear();
      vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (failUrl && url.endsWith(failUrl) && init?.method === 'PUT' && calls.length <= 3) {
          return Promise.resolve(json({ error: 'nope' }, 400));
        }
        return Promise.resolve(json({}));
      }));
      const onChanged = vi.fn();
      const byProduct = new Map([
        ['a', restockItem('a', 'Rice', { level: 'item', target: { kind: 'months', value: 1 } })],
        ['b', restockItem('b', 'Beans')],
        ['c', restockItem('c', 'Oats')],
      ]);
      render(
        <><ToastHost /><SelectRestockActions productIds={['a', 'b', 'c']} restockByProduct={byProduct} productNames={new Map()} onDone={() => {}} onChanged={onChanged} /></>,
      );
      fireEvent.click(screen.getByRole('button', { name: "Don't restock these 3" }));
      await waitFor(() => expect(showUndo).toHaveBeenCalled());
      calls.length = 0;
      return onChanged;
    };
    const undo = () => {
      const toast = vi.mocked(showUndo).mock.calls[0]?.[0] as { onUndo: () => void };
      toast.onUndo();
    };

    it('restores own targets with PUT and inherited ones with DELETE', async () => {
      const onChanged = await run();
      undo();
      await waitFor(() => expect(onChanged).toHaveBeenCalled());
      expect(calls).toEqual([
        { method: 'PUT', url: '/api/restock/items/item-a', body: { kind: 'months', value: 1 } },
        { method: 'DELETE', url: '/api/restock/items/item-b', body: undefined },
        { method: 'DELETE', url: '/api/restock/items/item-c', body: undefined },
      ]);
    });

    it('only touches the products that were saved', async () => {
      const onChanged = await run('item-c');
      // item-c failed to save, so it is not in the undo set.
      calls.length = 0;
      undo();
      await waitFor(() => expect(onChanged).toHaveBeenCalled());
      expect(calls.map((c) => c.url)).toEqual(['/api/restock/items/item-a', '/api/restock/items/item-b']);
    });

    it('names a product whose restore failed', async () => {
      const onChanged = await run();
      vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) =>
        Promise.resolve(String(input).endsWith('item-b') ? json({ error: 'nope' }, 500) : json({}))));
      undo();
      await waitFor(() => expect(onChanged).toHaveBeenCalled());
      expect(await screen.findByText("Couldn't restore the old target for Beans.")).toBeInTheDocument();
    });
  });
});
