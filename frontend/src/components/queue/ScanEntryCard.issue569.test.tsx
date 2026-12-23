import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastHost, cleanToasts } from '@stockbot/ui/primitives';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ScanEntryCard } from './ScanEntryCard';
import type { ScanEntry } from '@stockbot/shared/types';

const barcode = '074182463298';
const catalogId = '074182463298';
const catalogName = 'Milk & Honey Scent Liquid Soap Refill';

interface Call {
  method: string;
  url: string;
  body?: unknown;
}

const resolvedEntry = (): ScanEntry => ({
  id: 'scan-569',
  userId: 'user-1',
  barcode,
  scannedAt: '2026-11-08T19:34:52.000Z',
  direction: 'stock_out',
  unitCount: 1,
  expiresAt: null,
  status: 'pending',
  productId: catalogId,
  product: {
    id: catalogId,
    name: catalogName,
    category: 'Personal care',
    unitOfMeasure: 'bottle',
  },
  committedAt: null,
  createdAt: '2026-11-08T19:34:52.000Z',
});

const unresolvedEntry = (): ScanEntry => ({
  ...resolvedEntry(),
  productId: null,
  product: undefined,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function stubQueueFetch(calls: Call[], onHand = 0) {
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown;
    calls.push({ method, url, body });
    if (url.endsWith('/commit') && method === 'POST') {
      return Promise.resolve(json({
        error: 'barcode is not linked',
        code: 'no_item',
        suggestions: [],
      }, 409));
    }
    if (url.startsWith('/api/products/lookup')) {
      return Promise.resolve(json({ product: null, source: '' }));
    }
    if (url === '/api/products' && method === 'POST') {
      const written = body as { name: string };
      return Promise.resolve(json({
        id: 'prod-typed-new',
        name: written.name,
        category: '',
        unitOfMeasure: '',
        createdAt: '2026-11-08T19:34:59.000Z',
      }, 201));
    }
    if (url === '/api/products/overrides' && method === 'POST') {
      return Promise.resolve(json({ ...(body as object), source: 'user' }));
    }
    if (url === `/api/products/${catalogId}` && method === 'PUT') {
      return Promise.resolve(json({
        id: catalogId,
        name: (body as { name: string }).name,
        category: 'Personal care',
        unitOfMeasure: 'bottle',
        createdAt: '2026-11-08T19:34:53.000Z',
      }));
    }
    if (url === '/api/scans/scan-569' && method === 'PATCH') {
      const written = body as { productId?: string; status?: string };
      return Promise.resolve(json({
        ...resolvedEntry(),
        productId: written.productId ?? catalogId,
        status: written.status ?? 'pending',
        onHand,
        product: {
          id: written.productId ?? catalogId,
          name: catalogName,
          category: 'Personal care',
          unitOfMeasure: 'bottle',
        },
      }));
    }
    if (url === '/api/inventory' || url.startsWith('/api/inventory?')) return Promise.resolve(json([]));
    return Promise.resolve(json([]));
  }));
}

async function openDefinePanel() {
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await screen.findByRole('region', { name: 'New item' });
}

const scanPatchCall = (calls: Call[]) =>
  calls.find((call) => call.url === '/api/scans/scan-569' && call.method === 'PATCH');

const displayNamePutCall = (calls: Call[]) =>
  calls.find((call) => call.url === `/api/products/${catalogId}` && call.method === 'PUT');

function linkCallIndex(calls: Call[]) {
  return calls.findIndex((call) => call.url === '/api/scans/scan-569' && call.method === 'PATCH');
}

function renameCallIndex(calls: Call[]) {
  return calls.findIndex((call) => call.url === `/api/products/${catalogId}` && call.method === 'PUT');
}

describe('issue 569: add as a new item on resolved stock-out', () => {
  beforeEach(() => {
    cleanToasts();
  });

  afterEach(() => {
    cleanToasts();
    vi.unstubAllGlobals();
  });

  it('links the scan to the resolved catalog product without creating a fork', async () => {
    const calls: Call[] = [];
    stubQueueFetch(calls, 0);
    const onChanged = vi.fn();

    render(
      <ScanEntryCard entry={resolvedEntry()} selected={false} onSelectedChange={vi.fn()} onChanged={onChanged} />,
    );

    await openDefinePanel();
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Product name' })).toHaveValue(catalogName);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));

    await waitFor(() => {
      expect(calls.some((call) => call.url === '/api/products' && call.method === 'POST')).toBe(false);
      expect(calls.some((call) => call.url === '/api/products/overrides' && call.method === 'POST')).toBe(false);
      expect(displayNamePutCall(calls)).toBeUndefined();
      const patch = scanPatchCall(calls);
      expect(patch?.body).toEqual({ productId: catalogId, status: 'pending' });
      expect(onChanged).toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Add it and take it out' })).toBeInTheDocument();
    });
  });

  it('does not rename when the prefilled catalog name is accepted unchanged', async () => {
    const calls: Call[] = [];
    stubQueueFetch(calls, 0);

    render(
      <ScanEntryCard entry={resolvedEntry()} selected={false} onSelectedChange={vi.fn()} onChanged={vi.fn()} />,
    );

    await openDefinePanel();
    const nameField = screen.getByRole('textbox', { name: 'Product name' });
    await waitFor(() => expect(nameField).toHaveValue(catalogName));
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));

    await waitFor(() => {
      expect(displayNamePutCall(calls)).toBeUndefined();
      expect(scanPatchCall(calls)?.body).toEqual({ productId: catalogId, status: 'pending' });
      expect(screen.getByRole('button', { name: 'Add it and take it out' })).toBeInTheDocument();
    });
  });

  it('saves an edited name as the household display name on the existing product', async () => {
    const calls: Call[] = [];
    stubQueueFetch(calls, 0);
    const edited = 'Milk & Honey refill';

    render(
      <ScanEntryCard entry={resolvedEntry()} selected={false} onSelectedChange={vi.fn()} onChanged={vi.fn()} />,
    );

    await openDefinePanel();
    fireEvent.change(screen.getByRole('textbox', { name: 'Product name' }), { target: { value: edited } });
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));

    await waitFor(() => {
      const rename = displayNamePutCall(calls);
      expect(rename?.body).toMatchObject({
        name: edited,
        category: 'Personal care',
        unitOfMeasure: 'bottle',
      });
      expect(scanPatchCall(calls)?.body).toEqual({ productId: catalogId, status: 'pending' });
      expect(calls.some((call) => call.url === '/api/products' && call.method === 'POST')).toBe(false);
      expect(calls.some((call) => call.url === '/api/products/overrides' && call.method === 'POST')).toBe(false);
      expect(renameCallIndex(calls)).toBeGreaterThanOrEqual(0);
      expect(linkCallIndex(calls)).toBeGreaterThan(renameCallIndex(calls));
      expect(screen.getByRole('button', { name: 'Add it and take it out' })).toBeInTheDocument();
    });
  });

  it('shows approved copy when linking the resolved catalog product fails', async () => {
    const calls: Call[] = [];
    const edited = 'Household soap name';
    let patchAttempts = 0;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
      if (url.endsWith('/commit') && method === 'POST') {
        return Promise.resolve(json({
          error: 'barcode is not linked',
          code: 'no_item',
          suggestions: [],
        }, 409));
      }
      if (url.startsWith('/api/products/lookup')) {
        return Promise.resolve(json({ product: null, source: '' }));
      }
      if (url === `/api/products/${catalogId}` && method === 'PUT') {
        return Promise.resolve(json({
          id: catalogId,
          name: (JSON.parse(String(init?.body)) as { name: string }).name,
          category: 'Personal care',
          unitOfMeasure: 'bottle',
          createdAt: '2026-11-08T19:34:53.000Z',
        }));
      }
      if (url === '/api/scans/scan-569' && method === 'PATCH') {
        patchAttempts += 1;
        if (patchAttempts === 1) {
          return Promise.resolve(json({ error: 'internal detail', code: 'internal' }, 500));
        }
        const written = JSON.parse(String(init?.body)) as { productId?: string; status?: string };
        return Promise.resolve(json({
          ...resolvedEntry(),
          productId: written.productId ?? catalogId,
          status: written.status ?? 'pending',
          onHand: 0,
          product: {
            id: catalogId,
            name: edited,
            category: 'Personal care',
            unitOfMeasure: 'bottle',
          },
        }));
      }
      if (url === '/api/inventory' || url.startsWith('/api/inventory?')) return Promise.resolve(json([]));
      return Promise.resolve(json([]));
    }));

    const onChanged = vi.fn();

    render(
      <>
        <ToastHost />
        <ScanEntryCard entry={resolvedEntry()} selected={false} onSelectedChange={vi.fn()} onChanged={onChanged} />
      </>,
    );

    await openDefinePanel();
    const nameField = screen.getByRole('textbox', { name: 'Product name' });
    fireEvent.change(nameField, { target: { value: edited } });
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));

    await waitFor(() => {
      expect(within(screen.getByRole('alert')).getByText("Couldn't add it. Try again.")).toBeInTheDocument();
    });
    expect(screen.queryByText('internal detail')).not.toBeInTheDocument();
    expect(calls.some((call) => call.url === '/api/products' && call.method === 'POST')).toBe(false);
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.queryByText('Added and taken out.')).not.toBeInTheDocument();
    expect(nameField).toHaveValue(edited);
    expect(screen.getByRole('button', { name: 'Add as a new item' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));

    await waitFor(() => {
      expect(patchAttempts).toBe(2);
      expect(onChanged).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Add it and take it out' })).toBeInTheDocument();
    });
  });

  it('shows conflicting-fields server text when adopt-existing link is rejected', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/commit') && method === 'POST') {
        return Promise.resolve(json({
          error: 'barcode is not linked',
          code: 'no_item',
          suggestions: [],
        }, 409));
      }
      if (url.startsWith('/api/products/lookup')) {
        return Promise.resolve(json({ product: null, source: '' }));
      }
      if (url === '/api/scans/scan-569' && method === 'PATCH') {
        return Promise.resolve(json({ error: 'Choose one change at a time.', code: 'conflicting_fields' }, 400));
      }
      if (url === '/api/inventory' || url.startsWith('/api/inventory?')) return Promise.resolve(json([]));
      return Promise.resolve(json([]));
    }));

    render(
      <>
        <ToastHost />
        <ScanEntryCard entry={resolvedEntry()} selected={false} onSelectedChange={vi.fn()} onChanged={vi.fn()} />
      </>,
    );

    await openDefinePanel();
    const nameField = screen.getByRole('textbox', { name: 'Product name' });
    await waitFor(() => expect(nameField).toHaveValue(catalogName));
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));

    await waitFor(() => {
      expect(within(screen.getByRole('alert')).getByText('Choose one change at a time.')).toBeInTheDocument();
    });
    expect(screen.queryByText("Couldn't add it. Try again.")).not.toBeInTheDocument();
    expect(nameField).toHaveValue(catalogName);
    expect(screen.getByRole('button', { name: 'Add as a new item' })).toBeEnabled();
  });

  it('shows create-path copy when product creation fails', async () => {
    const calls: Call[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown;
      calls.push({ method, url, body });
      if (url.endsWith('/commit') && method === 'POST') {
        return Promise.resolve(json({
          error: 'barcode is not linked',
          code: 'no_item',
          suggestions: [],
        }, 409));
      }
      if (url.startsWith('/api/products/lookup')) {
        return Promise.resolve(json({ product: null, source: '' }));
      }
      if (url === '/api/products' && method === 'POST') {
        return Promise.reject(new Error(''));
      }
      if (url === '/api/inventory' || url.startsWith('/api/inventory?')) return Promise.resolve(json([]));
      return Promise.resolve(json([]));
    }));

    const typed = 'New pantry item';
    const onChanged = vi.fn();

    render(
      <>
        <ToastHost />
        <ScanEntryCard entry={unresolvedEntry()} selected={false} onSelectedChange={vi.fn()} onChanged={onChanged} />
      </>,
    );

    await openDefinePanel();
    const nameField = screen.getByRole('textbox', { name: 'Product name' });
    fireEvent.change(nameField, { target: { value: typed } });
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));

    await waitFor(() => {
      expect(within(screen.getByRole('alert')).getByText('Unable to create product.')).toBeInTheDocument();
    });
    expect(screen.queryByText("Couldn't add it. Try again.")).not.toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.queryByText('Added and taken out.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add it and take it out' })).not.toBeInTheDocument();
    expect(nameField).toHaveValue(typed);
    expect(screen.getByRole('button', { name: 'Add as a new item' })).toBeEnabled();
    expect(calls.filter((call) => call.url === '/api/products' && call.method === 'POST')).toHaveLength(1);
    expect(calls.some((call) => call.url === '/api/scans/scan-569' && call.method === 'PATCH')).toBe(false);
  });

  it('shows server text when create-path linking hits conflicting_fields', async () => {
    const calls: Call[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown;
      calls.push({ method, url, body });
      if (url.endsWith('/commit') && method === 'POST') {
        return Promise.resolve(json({
          error: 'barcode is not linked',
          code: 'no_item',
          suggestions: [],
        }, 409));
      }
      if (url.startsWith('/api/products/lookup')) {
        return Promise.resolve(json({ product: null, source: '' }));
      }
      if (url === '/api/products' && method === 'POST') {
        const written = body as { name: string };
        return Promise.resolve(json({
          id: 'prod-typed-new',
          name: written.name,
          category: '',
          unitOfMeasure: '',
          createdAt: '2026-11-08T19:34:59.000Z',
        }, 201));
      }
      if (url === '/api/products/overrides' && method === 'POST') {
        return Promise.resolve(json({ ...(body as object), source: 'user' }));
      }
      if (url === '/api/scans/scan-569' && method === 'PATCH') {
        return Promise.resolve(json({ error: 'Choose one change at a time.', code: 'conflicting_fields' }, 400));
      }
      if (url === '/api/inventory' || url.startsWith('/api/inventory?')) return Promise.resolve(json([]));
      return Promise.resolve(json([]));
    }));

    const typed = 'Shelf-stable milk';
    const onChanged = vi.fn();

    render(
      <>
        <ToastHost />
        <ScanEntryCard entry={unresolvedEntry()} selected={false} onSelectedChange={vi.fn()} onChanged={onChanged} />
      </>,
    );

    await openDefinePanel();
    const nameField = screen.getByRole('textbox', { name: 'Product name' });
    fireEvent.change(nameField, { target: { value: typed } });
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));

    await waitFor(() => {
      expect(within(screen.getByRole('alert')).getByText('Choose one change at a time.')).toBeInTheDocument();
    });
    expect(screen.queryByText('Unable to create product.')).not.toBeInTheDocument();
    expect(screen.queryByText("Couldn't add it. Try again.")).not.toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
    expect(nameField).toHaveValue(typed);
    expect(screen.getByRole('button', { name: 'Add as a new item' })).toBeEnabled();
    expect(calls.some((call) => call.url === '/api/products' && call.method === 'POST')).toBe(true);
    expect(calls.some((call) => call.url === '/api/scans/scan-569' && call.method === 'PATCH')).toBe(true);
  });

  it('still creates a product when the scan never resolved to one', async () => {
    const calls: Call[] = [];
    stubQueueFetch(calls, 0);
    const typed = 'Hand soap';

    render(
      <ScanEntryCard entry={unresolvedEntry()} selected={false} onSelectedChange={vi.fn()} onChanged={vi.fn()} />,
    );

    await openDefinePanel();
    fireEvent.change(screen.getByRole('textbox', { name: 'Product name' }), { target: { value: typed } });
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));

    await waitFor(() => {
      const product = calls.find((call) => call.url === '/api/products' && call.method === 'POST');
      const override = calls.find((call) => call.url === '/api/products/overrides' && call.method === 'POST');
      const patch = calls.find((call) => call.url === '/api/scans/scan-569' && call.method === 'PATCH');
      expect(product?.body).toMatchObject({ name: typed, barcode });
      expect(override?.body).toEqual({ barcode, productId: 'prod-typed-new' });
      expect(patch?.body).toEqual({ productId: 'prod-typed-new', status: 'pending' });
    });
  });
});

describe('Open Food Facts offer after naming', () => {
  const offerText = "You named this. Open Food Facts doesn't know it.";
  const household = 'house-1';

  beforeEach(() => {
    cleanToasts();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanToasts();
    vi.unstubAllGlobals();
  });

  const nameIt = async (typed: string) => {
    await openDefinePanel();
    fireEvent.change(screen.getByRole('textbox', { name: 'Product name' }), { target: { value: typed } });
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));
  };

  const renderCard = (entry: ScanEntry) =>
    render(
      <ScanEntryCard
        entry={entry}
        householdId={household}
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

  it('offers Open Food Facts once for a barcode the household named', async () => {
    stubQueueFetch([], 0);
    const first = renderCard(unresolvedEntry());
    await nameIt('Hand soap');

    const link = await screen.findByRole('link', { name: /Add to Open Food Facts/ });
    expect(screen.getByText(offerText)).toBeInTheDocument();
    expect(link).toHaveAttribute('href', `https://world.openfoodfacts.org/product/${barcode}`);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText(offerText)).not.toBeInTheDocument();

    first.unmount();
    renderCard(unresolvedEntry());
    await nameIt('Hand soap');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add it and take it out' })).toBeInTheDocument());
    expect(screen.queryByText(offerText)).not.toBeInTheDocument();
  });

  it('does not offer it for a product that came from Open Food Facts', async () => {
    stubQueueFetch([], 0);
    renderCard(resolvedEntry());
    await nameIt('Household soap name');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Add it and take it out' })).toBeInTheDocument());
    expect(screen.queryByText(offerText)).not.toBeInTheDocument();
  });

  it('does not offer it when naming fails', async () => {
    const base = vi.fn();
    stubQueueFetch([], 0);
    const stubbed = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      base();
      if (String(input) === '/api/scans/scan-569' && init?.method === 'PATCH') {
        return Promise.resolve(json({ error: 'boom' }, 500));
      }
      return stubbed(input, init);
    }));
    renderCard(unresolvedEntry());
    await nameIt('Hand soap');

    await waitFor(() => expect(base.mock.calls.length).toBeGreaterThan(0));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Add it and take it out' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add as a new item' })).toBeEnabled();
    });
    expect(screen.queryByText(offerText)).not.toBeInTheDocument();
  });
});
