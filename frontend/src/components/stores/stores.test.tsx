import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoresSection } from './StoresSection';
import { WhereToBuySheet } from './WhereToBuySheet';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

interface FakeStore { id: string; name: string; kind: string; position: number; linkedProvider: string | null }
const mk = (id: string, name: string, linkedProvider: string | null = null): FakeStore =>
  ({ id, name, kind: 'physical', position: 0, linkedProvider });

interface Call { method: string; url: string; body: unknown }

function fakeApi(initial: FakeStore[], tags: { product?: string[]; group?: string[] } = {}) {
  let stores = initial;
  const calls: Call[] = [];
  const list = () => ({ stores, defaultStoreId: null, lookupsEnabled: false, canConnect: false });
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    const b = body as { name?: string; storeIds?: string[] } | undefined;
    if (url === '/api/stores' && method === 'GET') return Promise.resolve(json(list()));
    if (url === '/api/stores' && method === 'POST') {
      const s = mk('new', b?.name ?? '');
      stores = [...stores, s];
      return Promise.resolve(json(s, 201));
    }
    if (url === '/api/stores/order') {
      const ids = b?.storeIds ?? [];
      stores = ids.map((id) => stores.find((s) => s.id === id)!);
      return Promise.resolve(json(list()));
    }
    if (url.endsWith('/removal-preview')) {
      return Promise.resolve(json({ storeId: 'x', openLines: 2, runOverrides: 0, usualChoices: 0, personChoices: 0, checkedItems: 0, tripsKept: 0, isDefault: false, isLinked: false }));
    }
    if (url.startsWith('/api/stores/') && method === 'PATCH') {
      const id = url.split('/')[3];
      stores = stores.map((s) => (s.id === id ? { ...s, name: b?.name ?? s.name } : s));
      return Promise.resolve(json(stores.find((s) => s.id === id)));
    }
    if (url.startsWith('/api/stores/') && method === 'DELETE') {
      const id = url.split('/')[3];
      stores = stores.filter((s) => s.id !== id);
      return Promise.resolve(json({}));
    }
    if (url === '/api/products/p1/stores') {
      if (method === 'PUT') tags.product = b?.storeIds ?? [];
      return Promise.resolve(json({ storeIds: tags.product ?? [], groupStoreIds: [], effectiveStoreIds: tags.product ?? [] }));
    }
    if (url === '/api/groups/g1/stores') {
      if (method === 'PUT') tags.group = b?.storeIds ?? [];
      return Promise.resolve(json({ storeIds: tags.group ?? [] }));
    }
    return Promise.resolve(json({}, 404));
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('StoresSection', () => {
  it('scrolls to and focuses the Stores heading when opened at #stores', async () => {
    fakeApi([mk('a', 'Smiths')]);
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    window.location.hash = '#stores';
    try {
      render(<StoresSection />);
      await screen.findByText(/Smiths/);
      expect(scroll).toHaveBeenCalled();
      expect(screen.getByRole('heading', { name: 'Stores' })).toHaveFocus();
    } finally {
      scroll.mockRestore();
      window.location.hash = '';
    }
  });

  it('adds, renames, reorders and removes a store', async () => {
    const calls = fakeApi([mk('a', 'Smiths', 'kroger'), mk('b', 'Costco')]);
    render(<StoresSection />);
    expect(await screen.findByText(/Smiths/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Smiths' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Add a store'), { target: { value: 'Walmart' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add store' }));
    expect(await screen.findByText('Walmart')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Rename Costco' }));
    fireEvent.change(screen.getByLabelText('Name for Costco'), { target: { value: 'Costco Wholesale' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('Costco Wholesale')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Move Costco Wholesale up' }));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/stores/order')?.body).toEqual({ storeIds: ['b', 'a', 'new'] }));

    fireEvent.click(await screen.findByRole('button', { name: 'Remove Walmart' }));
    expect(await screen.findByText(/2 open list lines will move/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Remove store' }));
    await waitFor(() => expect(screen.queryByText('Walmart')).not.toBeInTheDocument());
  });
});

describe('WhereToBuySheet', () => {
  it('saves a toggled store for a product', async () => {
    const calls = fakeApi([mk('a', 'Costco'), mk('b', 'Walmart')], { product: ['a'] });
    render(<WhereToBuySheet opened target={{ kind: 'product', id: 'p1', name: 'Beef' }} onClose={() => {}} />);
    const walmart = await screen.findByRole('switch', { name: 'Walmart' });
    expect(screen.getByRole('switch', { name: 'Costco' })).toBeChecked();
    fireEvent.click(walmart);
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ storeIds: ['a', 'b'] }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Walmart' })).toBeChecked());
  });

  it('saves a toggled store for a group', async () => {
    const calls = fakeApi([mk('a', 'Costco')]);
    render(<WhereToBuySheet opened target={{ kind: 'group', id: 'g1', name: 'Beef' }} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Costco' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ storeIds: ['a'] }));
  });
});

describe('WhereToBuySheet while stores load', () => {
  const holdStores = () => {
    let answer: (response: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/stores') return new Promise<Response>((resolve) => { answer = resolve; });
      if (url === '/api/products/p1/stores') return Promise.resolve(json({ storeIds: [], groupStoreIds: [], effectiveStoreIds: [] }));
      return Promise.resolve(json({}, 404));
    }));
    render(<WhereToBuySheet opened target={{ kind: 'product', id: 'p1', name: 'Beef' }} onClose={() => {}} />);
    return (response: Response) => answer(response);
  };

  it('shows a labelled loading indicator until the stores arrive', async () => {
    const answer = holdStores();
    expect(await screen.findByRole('progressbar', { name: 'Loading stores' })).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();

    answer(json({ stores: [mk('a', 'Costco')], defaultStoreId: null, lookupsEnabled: false, canConnect: false }));
    expect(await screen.findByRole('switch', { name: 'Costco' })).toBeInTheDocument();
    expect(screen.queryByRole('progressbar', { name: 'Loading stores' })).toBeNull();
  });

  it('replaces the loading indicator with the error when the stores fail to load', async () => {
    const answer = holdStores();
    expect(await screen.findByRole('progressbar', { name: 'Loading stores' })).toBeInTheDocument();

    answer(json({ error: 'Stores are unavailable right now.', code: 'internal' }, 500));
    expect(await screen.findByRole('alert')).toHaveTextContent('Stores are unavailable right now.');
    expect(screen.queryByRole('progressbar', { name: 'Loading stores' })).toBeNull();
  });
});

describe('Kroger cart store setting', () => {
  const withProviders = (calls: Call[]) => {
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/providers') return Promise.resolve(json([{ id: 'kroger', displayName: 'Kroger' }]));
      return inner(input, init);
    }));
    return calls;
  };

  it('lets an owner move the link to Smith\'s in a single request', async () => {
    const calls = withProviders(fakeApi([mk('s', "Smith's"), mk('c', 'Costco', 'kroger')]));
    render(<StoresSection isOwner />);
    fireEvent.click(await screen.findByRole('radio', { name: "Smith's" }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.url === '/api/stores').length).toBeGreaterThan(1));
    const patches = calls.filter((c) => c.method === 'PATCH').map((c) => [c.url, c.body]);
    expect(patches).toEqual([['/api/stores/s', { linkedProvider: 'kroger', moveLink: true }]]);
  });

  it('shows the setting to a non-owner without letting them change it', async () => {
    const calls = withProviders(fakeApi([mk('s', "Smith's")]));
    render(<StoresSection isOwner={false} />);
    const radio = await screen.findByRole('radio', { name: "Smith's" });
    expect(radio).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(radio);
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(screen.getByText('Only a household owner can change this.')).toBeTruthy();
  });

  it('hides the setting when Kroger is not available', async () => {
    fakeApi([mk('s', "Smith's")]);
    render(<StoresSection isOwner />);
    await screen.findByText("Smith's");
    expect(screen.queryByRole('radio')).toBeNull();
  });
});
