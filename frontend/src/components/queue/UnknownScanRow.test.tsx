import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastHost, cleanToasts } from '@stockbot/ui/primitives';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ScanEntryCard } from './ScanEntryCard';
import type { ScanEntry } from '@stockbot/shared/types';

const barcode = '049000000294';

const unknownScan = (overrides: Partial<ScanEntry> = {}): ScanEntry => ({
  id: 'scan-1',
  userId: 'user-1',
  barcode,
  scannedAt: '2026-10-18T04:00:00.000Z',
  direction: 'stock_out',
  unitCount: 1,
  expiresAt: null,
  status: 'pending',
  productId: null,
  committedAt: null,
  createdAt: '2026-10-18T04:00:00.000Z',
  ...overrides,
});

interface Call {
  method: string;
  url: string;
  body: unknown;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const installBackend = (lookupName?: string) => {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown;
    calls.push({ method, url, body });
    if (url.startsWith('/api/products/lookup')) {
      const product = lookupName === undefined
        ? null
        : { id: 'prod-lookup', name: lookupName, category: '', unitOfMeasure: '' };
      return Promise.resolve(json({ product, source: product === null ? '' : 'global' }));
    }
    if (url === '/api/products' && method === 'POST') {
      const written = body as { name: string };
      return Promise.resolve(json({ id: 'prod-new', name: written.name, category: '', unitOfMeasure: '', createdAt: '2026-10-18T04:40:00.000Z' }, 201));
    }
    if (url === '/api/products/overrides') return Promise.resolve(json({ source: 'user' }));
    if (url === '/api/scans/scan-1' && method === 'PATCH') {
      return Promise.resolve(json({ ...unknownScan(), productId: 'prod-new', status: 'pending', onHand: 0 }));
    }
    if (url === '/api/scans/scan-1/commit') {
      return Promise.resolve(json({
        removed: 1,
        backfilled: 1,
        itemId: 'item-new',
        backfill: { stockInMoveId: 'move-in', stockOutMoveId: 'move-out' },
      }));
    }
    return Promise.resolve(json([]));
  }));
  return calls;
};

const renderCard = (entry: ScanEntry, onChanged = vi.fn()) => {
  render(
    <>
      <ToastHost />
      <ScanEntryCard entry={entry} selected={false} onSelectedChange={vi.fn()} onChanged={onChanged} />
    </>,
  );
  return onChanged;
};

const expectNoLinkControls = () => {
  expect(screen.queryByRole('button', { name: "It's an item I already have" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Search products')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Use selected product' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  expect(screen.queryByText('New item')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
};

describe('unknown barcode: name it and go', () => {
  beforeEach(() => cleanToasts());
  afterEach(() => {
    cleanToasts();
    vi.unstubAllGlobals();
  });

  it('a stock-out shows What is it?, the lookup name, one save button and Remove', async () => {
    installBackend('Sour cream');
    renderCard(unknownScan());

    const row = screen.getByRole('region', { name: 'What is it?' });
    await waitFor(() => expect(within(row).getByRole('textbox', { name: 'Product name' })).toHaveValue('Sour cream'));
    expect(within(row).getByRole('button', { name: 'Save and mark 1 used' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expectNoLinkControls();
  });

  it('with no lookup name the field is empty and hints at what to type', () => {
    installBackend();
    renderCard(unknownScan());

    const field = screen.getByRole('textbox', { name: 'Product name' });
    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('placeholder', 'Type a name, like avocado oil');
    expect(screen.getByRole('button', { name: 'Save and mark 1 used' })).toBeDisabled();
  });

  it('one tap on a stock-out creates the product with the barcode, marks it used and says so', async () => {
    const calls = installBackend('Sour cream');
    const onChanged = renderCard(unknownScan({ unitCount: 2 }));
    const row = screen.getByRole('region', { name: 'What is it?' });
    await waitFor(() => expect(within(row).getByRole('textbox', { name: 'Product name' })).toHaveValue('Sour cream'));

    fireEvent.click(within(row).getByRole('button', { name: 'Save and mark 2 used' }));

    expect(await screen.findByText('Added Sour cream and marked 2 used.')).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
    const created = calls.find((call) => call.url === '/api/products' && call.method === 'POST');
    expect(created?.body).toMatchObject({ name: 'Sour cream', barcode });
    const commit = calls.find((call) => call.url === '/api/scans/scan-1/commit');
    expect(commit?.body).toEqual({ backfill: true });
    expect(calls.some((call) => call.url.includes('link-suggestions'))).toBe(false);
  });

  it('a typed name wins over the lookup name', async () => {
    const calls = installBackend('Sour cream');
    renderCard(unknownScan());
    const field = screen.getByRole('textbox', { name: 'Product name' });
    fireEvent.change(field, { target: { value: 'Tub of cream' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save and mark 1 used' }));

    expect(await screen.findByText('Added Tub of cream and marked 1 used.')).toBeInTheDocument();
    expect(calls.find((call) => call.url === '/api/products' && call.method === 'POST')?.body).toMatchObject({ name: 'Tub of cream' });
  });

  it('a stock-in saves and adds the units', async () => {
    const calls = installBackend('Oat milk');
    renderCard(unknownScan({ direction: 'stock_in', unitCount: 3 }));
    const row = screen.getByRole('region', { name: 'What is it?' });
    await waitFor(() => expect(within(row).getByRole('textbox', { name: 'Product name' })).toHaveValue('Oat milk'));
    expect(within(row).getByRole('button', { name: 'Save and add 3' })).toBeInTheDocument();
    expectNoLinkControls();

    fireEvent.click(within(row).getByRole('button', { name: 'Save and add 3' }));

    expect(await screen.findByText('Added Oat milk.')).toBeInTheDocument();
    const commit = calls.find((call) => call.url === '/api/scans/scan-1/commit');
    expect(commit?.body ?? {}).toEqual({});
  });

  it('a flagged scan shows the same row', async () => {
    installBackend('Hot sauce');
    renderCard(unknownScan({ status: 'flagged' }));

    const row = screen.getByRole('region', { name: 'What is it?' });
    await waitFor(() => expect(within(row).getByRole('textbox', { name: 'Product name' })).toHaveValue('Hot sauce'));
    expect(within(row).getByRole('button', { name: 'Save and mark 1 used' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expectNoLinkControls();
  });

  it('Remove cancels the scan', async () => {
    const calls = installBackend();
    renderCard(unknownScan());

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      const patch = calls.find((call) => call.url === '/api/scans/scan-1' && call.method === 'PATCH');
      expect(patch?.body).toEqual({ status: 'cancelled' });
    });
  });

  it('a failed save says so, creates the product once and lets the person retry', async () => {
    const calls: Call[] = [];
    let patches = 0;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: undefined });
      if (url.startsWith('/api/products/lookup')) return Promise.resolve(json({ product: null, source: '' }));
      if (url === '/api/products' && method === 'POST') {
        return Promise.resolve(json({ id: 'prod-new', name: 'Rice', category: '', unitOfMeasure: '', createdAt: '2026-10-18T04:40:00.000Z' }, 201));
      }
      if (url === '/api/scans/scan-1' && method === 'PATCH') {
        patches += 1;
        if (patches === 1) return Promise.resolve(json({ error: 'nope' }, 400));
        return Promise.resolve(json({ ...unknownScan(), productId: 'prod-new', onHand: 0 }));
      }
      if (url === '/api/scans/scan-1/commit') {
        return Promise.resolve(json({ removed: 1, backfilled: 1, itemId: 'i', backfill: { stockInMoveId: 'm', stockOutMoveId: 'o' } }));
      }
      return Promise.resolve(json({ source: 'user' }));
    }));
    renderCard(unknownScan());
    fireEvent.change(screen.getByRole('textbox', { name: 'Product name' }), { target: { value: 'Rice' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save and mark 1 used' }));
    expect(await screen.findByText("Couldn't add it. Try again.")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Save and mark 1 used' }));

    expect(await screen.findByText('Added Rice and marked 1 used.')).toBeInTheDocument();
    expect(calls.filter((call) => call.url === '/api/products' && call.method === 'POST')).toHaveLength(1);
  });
});
