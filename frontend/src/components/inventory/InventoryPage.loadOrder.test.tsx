import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '@stockbot/shared/types';
import { readLastKnown } from '../../api/lastKnown';
import { InventoryPage } from './InventoryPage';

const stage1 = vi.hoisted(() => ({ active: false }));
vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return { ...actual, stage1AuthActive: () => stage1.active || actual.stage1AuthActive() };
});

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly url: string;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private readonly listeners = new Map<string, Array<(event: MessageEvent) => void>>();
  constructor(url: string) { this.url = url; FakeEventSource.instances.push(this); }
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {}
  dispatch(type: string, payload: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(payload) } as MessageEvent);
  }
}

const row = (name: string, count: number): InventoryItem => ({
  item: {
    id: 'milk', userId: 'u', productId: 'product-milk',
    product: { id: 'product-milk', name, category: 'Dairy', unitOfMeasure: 'unit' },
    targetQuantity: null, createdAt: '2026-01-01T00:00:00Z', replenishmentMode: 'target',
  },
  instanceCount: count, nearExpiryCount: 0, expiredCount: 0, needsAttention: false,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Load = { resolve: (items: InventoryItem[]) => void; fail: () => void };

// Holds every /api/inventory read until the test settles it; the other reads fail quietly.
const holdInventory = () => {
  const loads: Load[] = [];
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    if (String(input) !== '/api/inventory') return Promise.resolve(json({ error: 'none' }, 404));
    return new Promise<Response>((resolve, reject) => {
      loads.push({ resolve: (items) => resolve(json(items)), fail: () => reject(new TypeError('Failed to fetch')) });
    });
  }));
  return loads;
};

const changed = () => act(async () => { window.dispatchEvent(new Event('stockbot:item-changed')); });
const settle = (action: () => void) => act(async () => { action(); await Promise.resolve(); });
const load = (loads: Load[], index: number) => {
  const found = loads[index];
  if (!found) throw new Error(`no inventory load ${index}`);
  return found;
};

describe('InventoryPage load order', () => {
  beforeEach(() => {
    localStorage.clear();
    FakeEventSource.instances = [];
    stage1.active = false;
    vi.stubGlobal('EventSource', FakeEventSource);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('keeps the newest data and cache when an older load finishes last', async () => {
    const loads = holdInventory();
    render(<MemoryRouter><InventoryPage /></MemoryRouter>);
    await vi.waitFor(() => expect(loads).toHaveLength(1));
    await changed();
    await vi.waitFor(() => expect(loads).toHaveLength(2));

    await settle(() => { load(loads, 1).resolve([row('Newer Milk', 5)]); });
    await screen.findByText('Newer Milk');
    await settle(() => { load(loads, 0).resolve([row('Older Milk', 1)]); });

    expect(screen.getByText('Newer Milk')).toBeInTheDocument();
    expect(screen.queryByText('Older Milk')).not.toBeInTheDocument();
    const saved = readLastKnown('inventory', (data): data is { items: InventoryItem[] } => typeof data === 'object' && data !== null);
    expect(saved?.data.items.map((entry) => entry.item.product.name)).toEqual(['Newer Milk']);
  });

  it('shows no error when an older load fails after a newer one succeeded', async () => {
    const loads = holdInventory();
    render(<MemoryRouter><InventoryPage /></MemoryRouter>);
    await vi.waitFor(() => expect(loads).toHaveLength(1));
    await changed();
    await vi.waitFor(() => expect(loads).toHaveLength(2));

    await settle(() => { load(loads, 1).resolve([row('Newer Milk', 5)]); });
    await screen.findByText('Newer Milk');
    await settle(() => { load(loads, 0).fail(); });

    expect(screen.getByText('Newer Milk')).toBeInTheDocument();
    expect(screen.queryByText(/Unable to load inventory/)).not.toBeInTheDocument();
    expect(screen.queryByText(/offline/i)).not.toBeInTheDocument();
  });

  it('reloads when a live item update arrived while a load was in flight', async () => {
    const loads = holdInventory();
    render(<MemoryRouter><InventoryPage /></MemoryRouter>);
    await vi.waitFor(() => expect(loads).toHaveLength(1));
    const source = FakeEventSource.instances[0]!;
    await act(async () => { source.dispatch('inventory', row('Live Milk', 9)); });

    await settle(() => { load(loads, 0).resolve([row('Loaded Milk', 1)]); });
    await vi.waitFor(() => expect(loads).toHaveLength(2));
    await settle(() => { load(loads, 1).resolve([row('Final Milk', 9)]); });
    expect(await screen.findByText('Final Milk')).toBeInTheDocument();
  });

  it('stops the fallback poll once the stream reopens, and can poll again after a later drop', async () => {
    stage1.active = true;
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const loads = holdInventory();
    render(<MemoryRouter><InventoryPage /></MemoryRouter>);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const source = FakeEventSource.instances[0]!;
    const baseline = loads.length;

    await act(async () => { source.onerror?.(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(loads).toHaveLength(baseline + 1);

    await act(async () => { source.onopen?.(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(loads).toHaveLength(baseline + 1);

    await act(async () => { source.onerror?.(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(loads).toHaveLength(baseline + 2);
  });
});
