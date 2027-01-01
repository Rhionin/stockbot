import { describe, expect, it, vi } from 'vitest';
import { ToastHost, cleanToasts } from '@stockbot/ui/primitives';
import { nth } from '@stockbot/shared/indexed';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ScanEntryCard } from './ScanEntryCard';
import { ServerNoticeBanner } from '../shell/ServerNoticeBanner';

const authNotConfigured = JSON.parse(
  readFileSync(join(process.cwd(), '../testdata/contract/auth_not_configured.json'), 'utf8'),
) as { code: string };
import type { ItemInstanceWithStatus, ScanEntry } from '@stockbot/shared/types';
import { formatExpiryDate } from './queueUtils';

const entry: ScanEntry = {
  id: 'scan-1',
  userId: 'default-user',
  barcode: '123',
  scannedAt: '2026-03-20T10:00:00Z',
  direction: 'stock_out',
  unitCount: 1,
  expiresAt: null,
  status: 'pending',
  productId: 'product-1',
  product: { id: 'product-1', name: 'Milk', category: 'Dairy', unitOfMeasure: 'carton' },
  committedAt: null,
  createdAt: '2026-03-20T10:00:00Z',
};

const instances: ItemInstanceWithStatus[] = [
  { id: 'later', itemId: 'item-1', stockInAt: '2026-03-02T00:00:00Z', expiresAt: '2026-05-01T00:00:00Z', removedAt: null, removalReason: null, createdAt: '2026-03-02T00:00:00Z', expiryStatus: 'ok' },
  { id: 'oldest', itemId: 'item-1', stockInAt: '2026-03-01T00:00:00Z', expiresAt: '2026-04-01T00:00:00Z', removedAt: null, removalReason: null, createdAt: '2026-03-01T00:00:00Z', expiryStatus: 'ok' },
  { id: 'undated', itemId: 'item-1', stockInAt: '2026-03-03T00:00:00Z', expiresAt: null, removedAt: null, removalReason: null, createdAt: '2026-03-03T00:00:00Z', expiryStatus: 'ok' },
];

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('ScanEntryCard stock-out review', () => {
  it('keeps a pending stock-out row lean and hides the expiration control', () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse(instances))));
    render(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const row = screen.getByRole('article', { name: 'Scan 123' });
    expect(within(row).getByText('Barcode: 123')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Decrease unit count' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Increase unit count' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Expiration date')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add expiration' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Use oldest available automatically' })).not.toBeInTheDocument();
    expect(screen.queryByText('Nothing on hand to take out.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More', expanded: false })).toBeInTheDocument();
  });

  it('shows the amber nothing-on-hand card with backfill and a disabled checkbox', () => {
    vi.stubGlobal('fetch', vi.fn());
    render(
      <ScanEntryCard
        entry={entry}
        nothingOnHand
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const card = screen.getByRole('article', { name: 'Scan 123, Nothing on hand to take out.' });
    expect(within(card).getByText('Nothing on hand to take out.')).toBeInTheDocument();
    expect(within(card).getByText('The app shows none on hand. If you had one anyway, this adds it and takes it out in one step.')).toBeInTheDocument();
    expect(within(card).getByText('!')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
    const offer = within(card).getByRole('button', { name: 'Add it and take it out' });
    expect(offer).toHaveAttribute('data-ui', expect.stringMatching(/\bscan-entry-offer\b/));
    expect(within(card).getByRole('button', { name: 'Increase unit count' })).toBeEnabled();
    expect(within(card).getByRole('textbox', { name: 'Unit count' })).toBeEnabled();
    fireEvent.click(within(card).getByRole('button', { name: 'Increase unit count' }));
    expect(within(card).getByText('The app shows none on hand. If you had 2 anyway, this adds them and takes them out in one step.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'More' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'More' }));
    expect(within(card).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    const checkbox = within(card).getByRole('checkbox', { name: 'Select scan for batch approval' });
    expect(checkbox).toHaveAttribute('aria-disabled', 'true');
    expect(checkbox).toHaveAttribute('aria-describedby', within(card).getByText('The app shows none on hand. If you had 2 anyway, this adds them and takes them out in one step.').id);
    expect(screen.queryByLabelText('Expiration date')).not.toBeInTheDocument();
  });

  it('does not render the expiration control by default even when the scan has a date', () => {
    vi.stubGlobal('fetch', vi.fn());
    render(
      <ScanEntryCard
        entry={{ ...entry, expiresAt: '2026-05-15T00:00:00Z' }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText('Expiration date')).not.toBeInTheDocument();
    expect(screen.queryByText(/Expires /)).not.toBeInTheDocument();
  });

  it('orders instances oldest first and commits the specifically selected instance', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/inventory/item-1/instances') return Promise.resolve(jsonResponse(instances));
      if (url === '/api/scans/scan-1/commit') return Promise.resolve(jsonResponse({ ...entry, status: 'committed' }));
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onChanged = vi.fn();
    render(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={onChanged}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More', expanded: false }));
    const options = await screen.findAllByRole('radio');
    expect(screen.getByRole('button', { name: 'More', expanded: true })).toBeInTheDocument();
    expect(screen.queryByLabelText('Expiration date')).not.toBeInTheDocument();
    const inOrder = [
      'Use oldest available automatically',
      `Expires ${formatExpiryDate('2026-04-01T00:00:00Z')}`,
      `Expires ${formatExpiryDate('2026-05-01T00:00:00Z')}`,
      'No expiration date',
    ].map((name) => screen.getByRole('radio', { name }));
    expect(options).toEqual(inOrder);
    fireEvent.click(nth(options, 2));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const commitCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/commit'));
    expect(JSON.parse(commitCall?.[1]?.body as string)).toEqual({ instanceId: 'later' });
  });
});

describe('ScanEntryCard approve scan rename', () => {
  it('shows the approve button with correct text and aria-label', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/inventory/item-1/instances') return Promise.resolve(jsonResponse(instances));
      if (url === '/api/scans/scan-1/commit') return Promise.resolve(jsonResponse({ ...entry, status: 'committed' }));
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, direction: 'stock_out' }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const button = screen.getByRole('button', { name: 'Confirm' });
    expect(button).toBeInTheDocument();
  });

  it('shows error message on simulated failure', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/inventory/item-1/instances') return Promise.resolve(jsonResponse(instances));
      if (url === '/api/scans/scan-1/commit') return Promise.reject(new Error('Network error'));
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    cleanToasts();
    render(
      <>
        <ToastHost />
        <ScanEntryCard
          entry={{ ...entry, direction: 'stock_out' }}
          itemId="item-1"
          selected={false}
          onSelectedChange={vi.fn()}
          onChanged={vi.fn()}
        />
      </>,
    );

    const button = screen.getByRole('button', { name: 'Confirm' });
    fireEvent.click(button);

    await waitFor(() => {
      const leaves = screen.getAllByText('Network error').filter((node) => node.childElementCount === 0);
      expect(leaves).toHaveLength(1);
      expect(within(screen.getByRole('alert')).getByText('Network error')).toBe(leaves[0]);
    });
    expect(within(screen.getByRole('article', { name: 'Scan 123' })).queryByRole('alert')).not.toBeInTheDocument();
    cleanToasts();
  });

  it('keeps the sign-in sentence in the banner and off the card', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/inventory/item-1/instances') return Promise.resolve(jsonResponse(instances));
      if (url === '/api/scans/scan-1/commit') {
        return Promise.resolve(new Response(JSON.stringify({
          error: "Sign-in isn't set up yet.",
          code: authNotConfigured.code,
        }), { status: 503, headers: { 'Content-Type': 'application/json' } }));
      }
      throw new Error(url);
    }));
    cleanToasts();
    render(
      <>
        <ToastHost />
        <ServerNoticeBanner />
        <ScanEntryCard
          entry={{ ...entry, direction: 'stock_out' }}
          itemId="item-1"
          selected={false}
          onSelectedChange={vi.fn()}
          onChanged={vi.fn()}
        />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByTestId('server-notice-banner')).toHaveTextContent("Sign-in isn't set up yet.");
    expect(within(screen.getByRole('article', { name: 'Scan 123' })).queryByText("Sign-in isn't set up yet.")).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss notification' })).not.toBeInTheDocument();
    cleanToasts();
  });

  it('shows fallback error message "Unable to confirm scan." when error is not an Error instance', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/inventory/item-1/instances') return Promise.resolve(jsonResponse(instances));
      if (url === '/api/scans/scan-1/commit') return Promise.reject({ statusCode: 500 });
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    cleanToasts();
    render(
      <>
        <ToastHost />
        <ScanEntryCard
          entry={{ ...entry, direction: 'stock_out' }}
          itemId="item-1"
          selected={false}
          onSelectedChange={vi.fn()}
          onChanged={vi.fn()}
        />
      </>,
    );

    const button = screen.getByRole('button', { name: 'Confirm' });
    fireEvent.click(button);

    await waitFor(() => {
      const leaves = screen.getAllByText('Unable to confirm scan.').filter((node) => node.childElementCount === 0);
      expect(leaves).toHaveLength(1);
      expect(within(screen.getByRole('alert')).getByText('Unable to confirm scan.')).toBe(leaves[0]);
    });
    expect(within(screen.getByRole('article', { name: 'Scan 123' })).queryByRole('alert')).not.toBeInTheDocument();
    cleanToasts();
  });
});

describe('ScanEntryCard remove control', () => {
  it('shows the remove button for pending entries with direction', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, status: 'pending', direction: 'stock_out' }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const button = screen.getByRole('button', { name: 'Remove' });
    expect(button).toBeInTheDocument();
  });

  it('shows the remove button for flagged entries', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, status: 'flagged', direction: null }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const button = screen.getByRole('button', { name: 'Remove' });
    expect(button).toBeInTheDocument();
  });

  it('sends the cancelled PATCH on successful removal', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/inventory/item-1/instances') return Promise.resolve(jsonResponse(instances));
      if (url === '/api/scans/scan-1') {
        expect(request?.method).toBe('PATCH');
        expect(JSON.parse(request?.body as string)).toEqual({ status: 'cancelled' });
        return Promise.resolve(jsonResponse({ ...entry, status: 'cancelled' }));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onChanged = vi.fn();

    render(
      <ScanEntryCard
        entry={{ ...entry, status: 'pending', direction: 'stock_out' }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={onChanged}
      />,
    );

    const button = screen.getByRole('button', { name: 'Remove' });
    fireEvent.click(button);

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('shows error message on simulated failure and keeps the card rendered', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/inventory/item-1/instances') return Promise.resolve(jsonResponse(instances));
      if (url === '/api/scans/scan-1') return Promise.reject(new Error('Network error'));
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, status: 'pending', direction: 'stock_out' }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const button = screen.getByRole('button', { name: 'Remove' });
    fireEvent.click(button);

    await waitFor(() => {
      const errorAlert = screen.getByRole('alert');
      expect(errorAlert).toBeInTheDocument();
      expect(errorAlert).toHaveTextContent('Network error');
    });

    const card = screen.getByRole('article', { name: 'Scan 123' });
    expect(card).toBeInTheDocument();
  });

  it('shows fallback error message "Unable to remove scan." when error is not an Error instance', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/inventory/item-1/instances') return Promise.resolve(jsonResponse(instances));
      if (url === '/api/scans/scan-1') return Promise.reject({ statusCode: 500 });
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, status: 'pending', direction: 'stock_out' }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const button = screen.getByRole('button', { name: 'Remove' });
    fireEvent.click(button);

    await waitFor(() => {
      const errorAlert = screen.getByRole('alert');
      expect(errorAlert).toBeInTheDocument();
      expect(errorAlert).toHaveTextContent('Unable to remove scan.');
    });
  });
});

describe('ScanEntryCard unit count controls', () => {
  it('shows unit count input when entry.status is pending', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, unitCount: 3 }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Unit count')).toBeInTheDocument();
  });

  it('does not show unit count input when entry.status is not pending', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, status: 'flagged' }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText('Unit count')).not.toBeInTheDocument();
  });
});

describe('ScanEntryCard direct numeric input', () => {
  it('sends expected PATCH for a valid confirmed value', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        expect(request?.method).toBe('PATCH');
        expect(JSON.parse(request?.body as string)).toEqual({ unitCount: 5 });
        return Promise.resolve(jsonResponse({ ...entry, unitCount: 5 }));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onChanged = vi.fn();

    render(
      <ScanEntryCard
        entry={{ ...entry, unitCount: 3 }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={onChanged}
      />,
    );

    const input = screen.getByLabelText<HTMLInputElement>('Unit count');
    expect(input).toHaveValue('3');
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(onChanged).toHaveBeenCalled();
    });
  });

  it('rejects invalid value (< 1) client-side with displayed count unchanged', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, unitCount: 3 }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const input = screen.getByLabelText<HTMLInputElement>('Unit count');
    expect(input).toHaveValue('3');
    
    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.blur(input);
    
    expect(input).toHaveValue('3');
    const patchCalls = fetchMock.mock.calls.filter(([url]) => url.includes('/scans/scan-1'));
    expect(patchCalls.length).toBe(0);
  });

  it('rejects invalid value (non-integer) client-side with displayed count unchanged', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, unitCount: 3 }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const input = screen.getByLabelText<HTMLInputElement>('Unit count');
    expect(input).toHaveValue('3');
    
    fireEvent.change(input, { target: { value: '2.5' } });
    expect(input).toHaveValue('2');
    
    fireEvent.blur(input);
    
    const patchCalls = fetchMock.mock.calls.filter(([url]) => url.includes('/scans/scan-1'));
    expect(patchCalls.length).toBe(1);
    expect(JSON.parse(nth(patchCalls, 0)[1]?.body as string)).toEqual({ unitCount: 2 });
  });

  it('shows error and reverts to previously confirmed count on failed PATCH', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        return Promise.reject(new Error('Network error'));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, unitCount: 3 }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const input = screen.getByLabelText<HTMLInputElement>('Unit count');
    expect(input).toHaveValue('3');
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.blur(input);

    await waitFor(() => {
      const errorAlerts = screen.getAllByRole('alert');
      const unitCountError = errorAlerts.find(alert => 
        alert.textContent.includes('Unable to update unit count.')
      );
      expect(unitCountError).toBeInTheDocument();
    });

    expect(input).toHaveValue('3');
  });

  it('shows fallback error message when error is not an Error instance', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        return Promise.reject({ statusCode: 500 });
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, unitCount: 3 }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const input = screen.getByLabelText<HTMLInputElement>('Unit count');
    expect(input).toHaveValue('3');
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.blur(input);

    await waitFor(() => {
      const errorAlerts = screen.getAllByRole('alert');
      const unitCountError = errorAlerts.find(alert => 
        alert.textContent.includes('Unable to update unit count.')
      );
      expect(unitCountError).toBeInTheDocument();
    });
  });

  it('clears error when user starts typing after error', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        return Promise.reject(new Error('Network error'));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, unitCount: 3 }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const input = screen.getByLabelText<HTMLInputElement>('Unit count');
    expect(input).toHaveValue('3');
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.blur(input);

    await waitFor(() => {
      const errorAlerts = screen.getAllByRole('alert');
      const unitCountError = errorAlerts.find(alert => 
        alert.textContent.includes('Unable to update unit count.')
      );
      expect(unitCountError).toBeInTheDocument();
    });

    fireEvent.change(input, { target: { value: '4' } });
    
    const errorAlertsAfter = screen.queryAllByRole('alert');
    const unitCountErrorAfter = errorAlertsAfter.find(alert => 
      alert.textContent.includes('Unable to update unit count.')
    );
    expect(unitCountErrorAfter).toBeUndefined();
  });

  it('sends PATCH on Enter key press', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        expect(request?.method).toBe('PATCH');
        expect(JSON.parse(request?.body as string)).toEqual({ unitCount: 4 });
        return Promise.resolve(jsonResponse({ ...entry, unitCount: 4 }));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onChanged = vi.fn();

    render(
      <ScanEntryCard
        entry={{ ...entry, unitCount: 3 }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={onChanged}
      />,
    );

    const input = screen.getByLabelText('Unit count');
    expect(input).toHaveValue('3');
    fireEvent.change(input, { target: { value: '4' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(onChanged).toHaveBeenCalled();
    });
  });
});

describe('ScanEntryCard batch selection checkbox', () => {
  it('renders the checkbox for pending entries', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const checkbox = screen.getByRole('checkbox', { name: 'Select scan for batch approval' });
    expect(checkbox).toBeInTheDocument();
  });

  it('does not render visible label text for the checkbox', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    screen.getByRole('checkbox', { name: 'Select scan for batch approval' });

    expect(screen.queryByText('Select scan for batch approval')).not.toBeInTheDocument();
    expect(screen.queryByText(/Select scan/)).not.toBeInTheDocument();
  });

  it('sets aria-label describing batch approval purpose', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const checkbox = screen.getByRole('checkbox', { name: 'Select scan for batch approval' });
    expect(checkbox).toHaveAttribute('aria-label', 'Select scan for batch approval');
    expect(checkbox.getAttribute('aria-label')).toContain('batch');
  });

  it('toggles checkbox from unchecked to checked and calls onSelectedChange', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const onSelectedChange = vi.fn();

    render(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={false}
        onSelectedChange={onSelectedChange}
        onChanged={vi.fn()}
      />,
    );

    const checkbox = screen.getByRole('checkbox', { name: 'Select scan for batch approval' });
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);

    expect(onSelectedChange).toHaveBeenCalledWith(true);
  });

  it('toggles checkbox from checked to unchecked and calls onSelectedChange', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const onSelectedChange = vi.fn();

    render(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={true}
        onSelectedChange={onSelectedChange}
        onChanged={vi.fn()}
      />,
    );

    const checkbox = screen.getByRole('checkbox', { name: 'Select scan for batch approval' });
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);

    expect(onSelectedChange).toHaveBeenCalledWith(false);
  });

  it('does not render checkbox for flagged entries', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, status: 'flagged' }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    expect(screen.queryByRole('checkbox', { name: 'Select scan for batch approval' })).not.toBeInTheDocument();
  });

  it('reflects the selected prop state in the checkbox', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = render(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const checkbox = screen.getByRole('checkbox', { name: 'Select scan for batch approval' });
    expect(checkbox).not.toBeChecked();

    rerender(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={true}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    expect(checkbox).toBeChecked();
  });
});

describe('ScanEntryCard expiration date input', () => {
  const stockIn: ScanEntry = { ...entry, direction: 'stock_in' };

  const renderStockInExpiry = (overrides: Partial<ScanEntry> = {}) => render(
    <ScanEntryCard
      entry={{ ...stockIn, ...overrides }}
      itemId="item-1"
      selected={false}
      onSelectedChange={vi.fn()}
      onChanged={vi.fn()}
    />,
  );

  const revealExpiry = () => {
    const add = screen.queryByRole('button', { name: 'Add expiration' });
    if (add) {
      fireEvent.click(add);
      return;
    }
    fireEvent.click(screen.getByRole('button', { name: 'Change expiration' }));
  };

  it('does not send PATCH when value has not changed', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    renderStockInExpiry({ expiresAt: '2026-05-15T00:00:00Z' });
    revealExpiry();

    const input = screen.getByLabelText<HTMLInputElement>('Expiration date');
    expect(input).toHaveValue('2026-05-15');
    fireEvent.blur(input);

    const patchCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/scans/scan-1'));
    expect(patchCalls.length).toBe(0);
  });

  it('shows error and resets to previously confirmed date on failed PATCH', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        return Promise.reject(new Error('Network error'));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderStockInExpiry({ expiresAt: '2026-05-15T00:00:00Z' });
    revealExpiry();

    const input = screen.getByLabelText<HTMLInputElement>('Expiration date');
    expect(input).toHaveValue('2026-05-15');
    fireEvent.change(input, { target: { value: '2026-06-01' } });
    fireEvent.blur(input);

    await waitFor(() => {
      const errorAlerts = screen.getAllByRole('alert');
      const expiryError = errorAlerts.find(alert =>
        alert.textContent.includes('Unable to update expiration date.')
      );
      expect(expiryError).toBeInTheDocument();
    });

    expect(input).toHaveValue('2026-05-15');
  });

  it('shows error and resets empty to empty on failed PATCH when original expiresAt was null', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        return Promise.reject(new Error('Network error'));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderStockInExpiry({ expiresAt: null });
    revealExpiry();

    const input = screen.getByLabelText<HTMLInputElement>('Expiration date');
    expect(input).toHaveValue('');
    fireEvent.change(input, { target: { value: '2026-06-01' } });
    fireEvent.blur(input);

    await waitFor(() => {
      const errorAlerts = screen.getAllByRole('alert');
      const expiryError = errorAlerts.find(alert =>
        alert.textContent.includes('Unable to update expiration date.')
      );
      expect(expiryError).toBeInTheDocument();
    });

    expect(input).toHaveValue('');
  });

  it('clears error when user starts typing after error', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        return Promise.reject(new Error('Network error'));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderStockInExpiry({ expiresAt: '2026-05-15T00:00:00Z' });
    revealExpiry();

    const input = screen.getByLabelText<HTMLInputElement>('Expiration date');
    fireEvent.change(input, { target: { value: '2026-06-01' } });
    fireEvent.blur(input);

    await waitFor(() => {
      const errorAlerts = screen.getAllByRole('alert');
      const expiryError = errorAlerts.find(alert =>
        alert.textContent.includes('Unable to update expiration date.')
      );
      expect(expiryError).toBeInTheDocument();
    });

    fireEvent.change(input, { target: { value: '2026-06-02' } });

    await waitFor(() => {
      expect(screen.queryByText('Unable to update expiration date.')).not.toBeInTheDocument();
    });
  });

  it('does not show date input when entry.status is not pending', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, status: 'flagged' }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText('Expiration date')).not.toBeInTheDocument();
  });

  it('shows fallback error message when error is not an Error instance', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        return Promise.reject({ statusCode: 500 });
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderStockInExpiry({ expiresAt: '2026-05-15T00:00:00Z' });
    revealExpiry();

    const input = screen.getByLabelText<HTMLInputElement>('Expiration date');
    fireEvent.change(input, { target: { value: '2026-06-01' } });
    fireEvent.blur(input);

    await waitFor(() => {
      const errorAlerts = screen.getAllByRole('alert');
      const expiryError = errorAlerts.find(alert =>
        alert.textContent.includes('Unable to update expiration date.')
      );
      expect(expiryError).toBeInTheDocument();
    });
  });
});

describe('ScanEntryCard stock-in confirmation', () => {
  const stockIn: ScanEntry = { ...entry, direction: 'stock_in' };

  const renderStockIn = (overrides: Partial<ScanEntry> = {}) => render(
    <ScanEntryCard
      entry={{ ...stockIn, ...overrides }}
      itemId="item-1"
      selected={false}
      onSelectedChange={vi.fn()}
      onChanged={vi.fn()}
    />,
  );

  it('shows a thumb stepper and keeps the expiration field collapsed', () => {
    vi.stubGlobal('fetch', vi.fn());
    renderStockIn();

    expect(screen.getByRole('article', { name: 'Scan 123' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Milk' })).toBeInTheDocument();
    const barcode = screen.getByText('Barcode: 123');
    expect(barcode).toHaveAttribute('data-ui', expect.stringMatching(/\bcopyable-barcode\b/));
    expect(barcode.closest('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Decrease unit count' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Increase unit count' })).toBeEnabled();
    expect(screen.getByLabelText('Unit count')).toHaveValue('1');
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add expiration' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Expiration date')).not.toBeInTheDocument();
  });

  it('saves a stepped count before confirm while the stepper delay is still waiting', async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      const body = request?.body === undefined ? undefined : JSON.parse(request.body as string);
      calls.push({ url, body });
      if (url === '/api/scans/scan-1' && request?.method === 'PATCH') {
        return Promise.resolve(jsonResponse({ ...stockIn, unitCount: (body as { unitCount: number }).unitCount }));
      }
      if (url.endsWith('/commit') && request?.method === 'POST') {
        return Promise.resolve(jsonResponse({ ...stockIn, status: 'committed', unitCount: 2 }));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    }));

    renderStockIn();
    fireEvent.click(screen.getByRole('button', { name: 'Increase unit count' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(calls.some((call) => call.url.endsWith('/commit'))).toBe(true);
    });
    const patchAt = calls.findIndex((call) => call.url === '/api/scans/scan-1');
    const commitAt = calls.findIndex((call) => call.url.endsWith('/commit'));
    expect(calls[patchAt]?.body).toEqual({ unitCount: 2 });
    expect(patchAt).toBeGreaterThanOrEqual(0);
    expect(patchAt).toBeLessThan(commitAt);
  });

  it('patches the same unit count when the stepper or the field changes it', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        bodies.push(JSON.parse(request?.body as string));
        const unitCount = (bodies[bodies.length - 1] as { unitCount: number }).unitCount;
        return Promise.resolve(jsonResponse({ ...stockIn, unitCount }));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    }));

    renderStockIn();
    fireEvent.click(screen.getByRole('button', { name: 'Increase unit count' }));
    expect(screen.getByLabelText('Unit count')).toHaveValue('2');
    fireEvent.click(screen.getByRole('button', { name: 'Increase unit count' }));
    expect(screen.getByLabelText('Unit count')).toHaveValue('3');
    expect(bodies).toEqual([]);

    await waitFor(() => {
      expect(bodies).toEqual([{ unitCount: 3 }]);
    });

    const input = screen.getByLabelText('Unit count');
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(bodies).toContainEqual({ unitCount: 5 });
    });
  });

  it('steps the count down without going below one', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        bodies.push(JSON.parse(request?.body as string));
        return Promise.resolve(jsonResponse({ ...stockIn, unitCount: 2 }));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    }));

    renderStockIn({ unitCount: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Decrease unit count' }));

    await waitFor(() => {
      expect(bodies).toEqual([{ unitCount: 2 }]);
    });

    expect(screen.getByRole('button', { name: 'Decrease unit count' })).toBeEnabled();
  });

  it('reveals the expiration field from Add expiration and saves it', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        expect(request?.method).toBe('PATCH');
        expect(JSON.parse(request?.body as string)).toEqual({ expiresAt: '2026-06-01T00:00:00.000Z' });
        return Promise.resolve(jsonResponse({ ...stockIn, expiresAt: '2026-06-01T00:00:00.000Z' }));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    }));

    renderStockIn();
    fireEvent.click(screen.getByRole('button', { name: 'Add expiration' }));
    const input = screen.getByLabelText('Expiration date');
    expect(input).toHaveValue('');
    fireEvent.change(input, { target: { value: '2026-06-01' } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(screen.getByText(`Expires ${formatExpiryDate('2026-06-01T00:00:00.000Z')}`)).toBeInTheDocument();
    });
    expect(screen.queryByLabelText('Expiration date')).not.toBeInTheDocument();
  });

  it('shows an existing expiration compactly and can change or clear it', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/scans/scan-1') {
        bodies.push(JSON.parse(request?.body as string));
        return Promise.resolve(jsonResponse({ ...stockIn, expiresAt: null }));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    }));

    renderStockIn({ expiresAt: '2026-05-15T00:00:00Z' });
    expect(screen.getByText(`Expires ${formatExpiryDate('2026-05-15T00:00:00.000Z')}`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add expiration' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Expiration date')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Change expiration' }));
    const input = screen.getByLabelText<HTMLInputElement>('Expiration date');
    expect(input).toHaveValue('2026-05-15');
    fireEvent.change(input, { target: { value: '2026-07-04' } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(screen.getByText(`Expires ${formatExpiryDate('2026-07-04T00:00:00.000Z')}`)).toBeInTheDocument();
    });
    expect(bodies[0]).toEqual({ expiresAt: '2026-07-04T00:00:00.000Z' });

    fireEvent.click(screen.getByRole('button', { name: 'Clear expiration' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Add expiration' })).toBeInTheDocument();
    });
    expect(bodies[1]).toEqual({ expiresAt: '0001-01-01T00:00:00.000Z' });
    expect(screen.queryByLabelText('Expiration date')).not.toBeInTheDocument();
  });

  it('cancels an opened expiration field without saving', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderStockIn();

    fireEvent.click(screen.getByRole('button', { name: 'Add expiration' }));
    expect(screen.getByLabelText('Expiration date')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel expiration' }));

    expect(screen.queryByLabelText('Expiration date')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add expiration' })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('ScanEntryCard provenance badge', () => {
  it('does not show the Open Food Facts label', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, product: { id: 'product-1', name: 'Milk', category: 'Dairy', unitOfMeasure: 'carton', externalSource: 'openfoodfacts' } }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    expect(screen.queryByText('Open Food Facts')).not.toBeInTheDocument();
  });

  it('does not display badge when product has no externalSource', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const badge = screen.queryByLabelText(/Product data from/);
    expect(badge).not.toBeInTheDocument();
  });

  it('does not display badge when product is null', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ScanEntryCard
        entry={{ ...entry, product: undefined }}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const badge = screen.queryByLabelText(/Product data from/);
    expect(badge).not.toBeInTheDocument();
  });
});

describe('ScanEntryCard group hint', () => {
  const hinted: ScanEntry = {
    ...entry,
    direction: 'stock_in',
    groupHint: { groupId: 'beans', name: 'Cut green beans' },
  };

  it('hides the group buttons when the scan has no hint', () => {
    vi.stubGlobal('fetch', vi.fn());
    render(
      <ScanEntryCard
        entry={entry}
        itemId="item-1"
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Add to group' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Not now' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Looks like/)).not.toBeInTheDocument();
  });

  it('adds the product to the group from the hint button', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/groups/beans/members') {
        expect(request?.method).toBe('POST');
        expect(JSON.parse(request?.body as string)).toEqual({ productIds: ['product-1'] });
        return Promise.resolve(jsonResponse({ id: 'beans', name: 'Cut green beans', members: [{ productId: 'product-1' }] }));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onChanged = vi.fn();
    render(
      <ScanEntryCard
        entry={hinted}
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={onChanged}
      />,
    );

    expect(screen.getByRole('checkbox', { name: 'Select scan for batch approval' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add to group' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith('/api/groups/beans/members', expect.any(Object));
  });

  it('records one from-scan suggestion when Not now is tapped', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, request?: RequestInit) => {
      const url = String(input);
      if (url === '/api/group-suggestions/from-scan') {
        expect(request?.method).toBe('POST');
        expect(JSON.parse(request?.body as string)).toEqual({ productId: 'product-1' });
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      throw new Error(`Unexpected ${request?.method ?? 'GET'} request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onChanged = vi.fn();
    render(
      <ScanEntryCard
        entry={hinted}
        selected={false}
        onSelectedChange={vi.fn()}
        onChanged={onChanged}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const posts = fetchMock.mock.calls.filter(([url]) => String(url) === '/api/group-suggestions/from-scan');
    expect(posts).toHaveLength(1);
  });
});
