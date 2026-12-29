import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProductEditor } from './ProductEditor';

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: /prefers-reduced-motion/.test(query),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
});

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('ProductEditor', () => {
  it('saves an edit with a contribution only after both opt-ins', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/products/prod-1' && request?.method === undefined) {
        return Promise.resolve(jsonResponse({
          id: 'prod-1',
          name: 'House Sponge',
          category: 'Cleaning',
          unitOfMeasure: 'each',
          createdAt: '2026-03-20T10:00:00Z',
          source: 'user',
          barcodes: ['012345678905'],
        }));
      }
      if (url === '/api/settings/contribution' && request?.method === 'PUT') {
        return Promise.resolve(jsonResponse({ enabled: true, configured: false }));
      }
      if (url === '/api/settings/contribution') {
        return Promise.resolve(jsonResponse({ enabled: false, configured: false }));
      }
      if (url === '/api/products/prod-1' && request?.method === 'PUT') {
        return Promise.resolve(jsonResponse({
          id: 'prod-1',
          name: 'Scrub Sponge',
          category: 'Cleaning',
          unitOfMeasure: 'each',
          createdAt: '2026-03-20T10:00:00Z',
          contribution: {
            status: 'not_configured',
            detail: 'Saved in your pantry. Nothing was sent because this Stockbot is not signed in to the open databases.',
          },
        }));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onSaved = vi.fn();

    render(
      <ProductEditor productId="prod-1" onSaved={onSaved} />,
    );

    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Edit product' }));
    expect(await screen.findByDisplayValue('House Sponge')).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('switch', { name: 'Let me contribute products I type in' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Contribute this product' }));
    fireEvent.change(screen.getByRole('textbox', { name: /^Product name/ }), { target: { value: 'Scrub Sponge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products/prod-1',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          name: 'Scrub Sponge',
          category: 'Cleaning',
          unitOfMeasure: 'each',
          contribute: true,
          contributeTo: 'openfoodfacts',
          barcode: '012345678905',
        }),
      }),
    );
  });

  const product = {
    id: 'prod-1',
    name: 'House Sponge',
    category: 'Cleaning',
    unitOfMeasure: 'each',
    createdAt: '2026-03-20T10:00:00Z',
    source: 'user',
    barcodes: [],
  };

  it('shows no editable fields while the product loads', async () => {
    let release: (response: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        if (String(input) === '/api/products/prod-1') {
          return new Promise<Response>((resolve) => {
            release = resolve;
          });
        }
        return Promise.resolve(jsonResponse({ enabled: false, configured: false }));
      }),
    );
    render(<ProductEditor productId="prod-1" onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit product' }));

    expect(screen.getByRole('status', { name: 'Loading product' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^Product name/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save product' })).not.toBeInTheDocument();

    release(jsonResponse(product));
    expect(await screen.findByDisplayValue('House Sponge')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading product' })).not.toBeInTheDocument();
  });

  it('offers Try again after a failed load and fills the form on success', async () => {
    let reads = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input) === '/api/products/prod-1') {
        reads += 1;
        return Promise.resolve(reads === 1 ? jsonResponse({ error: 'boom' }, 500) : jsonResponse(product));
      }
      return Promise.resolve(jsonResponse({ enabled: false, configured: false }));
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ProductEditor productId="prod-1" onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit product' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^Product name/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByDisplayValue('House Sponge')).toBeInTheDocument();
    expect(reads).toBe(2);
  });

  it('saves the "Doesn\'t have a barcode" mark and leaves it out when untouched', async () => {
    const bodies: unknown[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/products/prod-beef' && request?.method === 'PUT') {
        bodies.push(JSON.parse(String(request.body)));
        return Promise.resolve(jsonResponse({
          id: 'prod-beef', name: 'Ground beef', category: '', unitOfMeasure: '', createdAt: '2026-03-20T10:00:00Z', noBarcode: true,
        }));
      }
      if (url === '/api/products/prod-beef') {
        return Promise.resolve(jsonResponse({
          id: 'prod-beef', name: 'Ground beef', category: '', unitOfMeasure: '', createdAt: '2026-03-20T10:00:00Z', barcodes: [],
        }));
      }
      if (url === '/api/settings/contribution') {
        return Promise.resolve(jsonResponse({ enabled: false, configured: false }));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onSaved = vi.fn();

    render(<ProductEditor productId="prod-beef" onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit product' }));
    await screen.findByDisplayValue('Ground beef');
    fireEvent.click(await screen.findByRole('switch', { name: "Doesn't have a barcode" }));
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(bodies[0]).toMatchObject({ noBarcode: true });
  });
});
