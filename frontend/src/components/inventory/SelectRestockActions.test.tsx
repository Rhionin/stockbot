import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RestockItem } from '../../restock/types';
import { SelectRestockActions } from './SelectRestockActions';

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
});
