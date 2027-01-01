import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nth } from '@stockbot/shared/indexed';
import type { HouseholdStore } from '@stockbot/shared/types';
import type { StoreRemovalPreview, StoresListResponse } from '../../api/client';
import { StoresSection } from './StoresSection';

interface Held<T> { resolve: (value: T) => void; reject: (reason: unknown) => void; promise: Promise<T> }

const hold = <T,>(): Held<T> => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { resolve, reject, promise };
};

const api = vi.hoisted(() => ({
  lists: [] as Held<StoresListResponse>[],
  previews: [] as { id: string; held: Held<StoreRemovalPreview> }[],
  created: [] as string[],
  ordered: [] as string[][],
  deleted: [] as string[],
}));

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return {
    ...actual,
    listProviders: () => Promise.resolve([]),
    listStores: () => {
      const held = hold<StoresListResponse>();
      api.lists.push(held);
      return held.promise;
    },
    createStore: (name: string) => {
      api.created.push(name);
      return Promise.resolve(store('new', name));
    },
    orderStores: (ids: string[]) => {
      api.ordered.push(ids);
      return Promise.resolve(list([]));
    },
    storeRemovalPreview: (id: string) => {
      const held = hold<StoreRemovalPreview>();
      api.previews.push({ id, held });
      return held.promise;
    },
    deleteStore: (id: string) => {
      api.deleted.push(id);
      return Promise.resolve();
    },
  };
});

function store(id: string, name: string): HouseholdStore {
  return { id, name, kind: 'physical', position: 0, linkedProvider: null } as HouseholdStore;
}

function list(stores: HouseholdStore[]): StoresListResponse {
  return { stores, defaultStoreId: null, lookupsEnabled: false, canConnect: false } as StoresListResponse;
}

function preview(): StoreRemovalPreview {
  return {
    storeId: 'x', openLines: 0, runOverrides: 0, usualChoices: 0, personChoices: 0,
    checkedItems: 0, tripsKept: 0, isDefault: false, isLinked: false,
  };
}

async function answerList(index: number, stores: HouseholdStore[]) {
  await vi.waitFor(() => expect(api.lists.length).toBeGreaterThan(index));
  const held = nth(api.lists, index);
  await act(async () => { held.resolve(list(stores)); await held.promise; });
}

async function failList(index: number) {
  const held = nth(api.lists, index);
  await act(async () => { held.reject(new TypeError('Failed to fetch')); await held.promise.catch(() => undefined); });
}

const storeNames = () => screen.queryAllByRole('group').map((row) => row.getAttribute('aria-label'));

afterEach(() => {
  api.lists = [];
  api.previews = [];
  api.created = [];
  api.ordered = [];
  api.deleted = [];
});

describe('StoresSection answers that arrive out of order', () => {
  it('keeps a store added before the first list arrives', async () => {
    render(<StoresSection />);
    await vi.waitFor(() => expect(api.lists).toHaveLength(1));

    fireEvent.change(screen.getByLabelText('Add a store'), { target: { value: 'Walmart' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add store' }));
    await vi.waitFor(() => expect(api.lists).toHaveLength(2));

    await answerList(1, [store('a', 'Smiths'), store('new', 'Walmart')]);
    expect(storeNames()).toEqual(['Smiths', 'Walmart']);

    await answerList(0, [store('a', 'Smiths')]);
    expect(storeNames()).toEqual(['Smiths', 'Walmart']);
  });

  it('does not show an older list failure over a newer list', async () => {
    render(<StoresSection />);
    await vi.waitFor(() => expect(api.lists).toHaveLength(1));
    fireEvent.change(screen.getByLabelText('Add a store'), { target: { value: 'Walmart' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add store' }));
    await vi.waitFor(() => expect(api.lists).toHaveLength(2));

    await answerList(1, [store('new', 'Walmart')]);
    await failList(0);

    expect(storeNames()).toEqual(['Walmart']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the order from the newer of two overlapping reorders', async () => {
    render(<StoresSection />);
    await answerList(0, [store('a', 'Aldi'), store('b', 'Bashas'), store('c', 'Costco')]);

    fireEvent.click(screen.getByRole('button', { name: 'Move Costco up' }));
    await vi.waitFor(() => expect(api.lists).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Move Aldi down' }));
    await vi.waitFor(() => expect(api.lists).toHaveLength(3));

    await answerList(2, [store('b', 'Bashas'), store('a', 'Aldi'), store('c', 'Costco')]);
    await answerList(1, [store('a', 'Aldi'), store('c', 'Costco'), store('b', 'Bashas')]);

    expect(storeNames()).toEqual(['Bashas', 'Aldi', 'Costco']);
  });

  it('confirms removing the store pressed last when an older preview answers last', async () => {
    render(<StoresSection />);
    await answerList(0, [store('a', 'Aldi'), store('b', 'Bashas')]);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Aldi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Bashas' }));
    expect(api.previews.map((p) => p.id)).toEqual(['a', 'b']);

    const [older, newer] = [nth(api.previews, 0).held, nth(api.previews, 1).held];
    await act(async () => { newer.resolve(preview()); await newer.promise; });
    await act(async () => { older.resolve(preview()); await older.promise; });

    expect(screen.getByText(/^Remove Bashas\?/)).toBeInTheDocument();
    expect(screen.queryByText(/^Remove Aldi\?/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove store' }));
    await vi.waitFor(() => expect(api.deleted).toEqual(['b']));
  });
});
