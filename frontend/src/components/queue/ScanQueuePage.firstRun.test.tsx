import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ScanQueuePage } from './ScanQueuePage';
import { HouseholdSessionContext } from '../auth/householdSession';
import type { AuthSession } from '@stockbot/shared/contract';
import type { ScanEntry } from '@stockbot/shared/types';
import { stubQueueFetch } from '../../test/openQueue';

class QuietEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  addEventListener() {}
  close() {}
}

const session: AuthSession = {
  kind: 'account',
  user: { id: 'user-1', email: 'owner@test.example', name: 'Owner' },
  memberships: [{ householdId: 'h-1', name: 'Home', role: 'owner', deletedAt: null }],
  households: [{ id: 'h-1', name: 'Home', role: 'owner', deletedAt: null }],
  activeHouseholdId: 'h-1',
  operator: false,
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

function installBackend(options: { paired: boolean }) {
  const created: ScanEntry[] = [];
  stubQueueFetch(vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/scans') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { barcode: string };
      const entry = {
        id: 'created', userId: 'user-1', barcode: body.barcode, scannedAt: '2026-03-20T10:00:00Z', direction: 'stock_in',
        unitCount: 1, expiresAt: null, status: 'pending', productId: null, committedAt: null, createdAt: '2026-03-20T10:00:00Z',
      } as ScanEntry;
      created.push(entry);
      return Promise.resolve(json(entry));
    }
    if (url.endsWith('/api/scanner/config')) {
      return Promise.resolve(json({ stockInBarcode: 'STOCK_IN', stockOutBarcode: 'STOCK_OUT', currentMode: 'stock_in', connected: false }));
    }
    if (url.endsWith('/api/devices')) {
      return Promise.resolve(json({
        devices: options.paired
          ? [{ id: 'd-1', label: 'Pantry', kind: 'esp32_scanner', revokedAt: null, createdAt: '2026-03-01T00:00:00Z', lastSeenAt: null, online: false }]
          : [],
      }));
    }
    if (url.includes('status=pending')) return Promise.resolve(json(created));
    if (url.includes('/api/scans/history')) return Promise.resolve(json([]));
    if (url.includes('/kroger-app')) return Promise.resolve(json({ configured: false, status: 'ok', canManage: true }));
    return Promise.resolve(json([]));
  }));
}

function installCamera() {
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }),
      enumerateDevices: vi.fn().mockResolvedValue([]),
    },
  });
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
  window.BarcodeDetector = vi.fn(function BarcodeDetector() {
    return { detect: vi.fn().mockResolvedValue([]) };
  });
}

const renderPage = () => render(
  <HouseholdSessionContext.Provider value={{ required: false, logout: () => undefined, auth: session, replaceAuth: () => undefined }}>
    <ScanQueuePage />
  </HouseholdSessionContext.Provider>,
);

const statusLine = (text: string) => screen.getByText(text).closest('[data-ui~="scan-status"]');

describe('ScanQueuePage first run', () => {
  const originalPlay = HTMLMediaElement.prototype.play; // eslint-disable-line @typescript-eslint/unbound-method -- restored verbatim, never called detached
  const originalDetector = window.BarcodeDetector;
  const originalSecure = window.isSecureContext;

  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal('EventSource', QuietEventSource);
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
    HTMLMediaElement.prototype.play = originalPlay;
    if (originalDetector === undefined) delete window.BarcodeDetector;
    else window.BarcodeDetector = originalDetector;
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: originalSecure });
    vi.unstubAllGlobals();
  });

  it('opens the camera when the page is opened with ?camera=1', async () => {
    installCamera();
    installBackend({ paired: false });
    window.history.replaceState(null, '', '/?camera=1');

    renderPage();

    expect(await screen.findByLabelText('Camera preview')).toBeInTheDocument();
  });

  it('leaves the camera closed on a plain visit', async () => {
    installCamera();
    installBackend({ paired: false });

    renderPage();

    expect(await screen.findByText('No scanner connected.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scan with camera' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Camera preview')).not.toBeInTheDocument();
  });

  it('shows the never-paired line as idle and the lost-scanner line as an alert', async () => {
    installBackend({ paired: false });
    const first = renderPage();
    await screen.findByText('No scanner connected.');
    expect(statusLine('No scanner connected.')).toHaveAttribute('data-ui', expect.stringContaining('scan-status--idle'));
    expect(statusLine('No scanner connected.')).not.toHaveAttribute('data-ui', expect.stringContaining('scan-status--off'));
    first.unmount();

    installBackend({ paired: true });
    renderPage();
    await screen.findByText('Scanner disconnected.');
    expect(statusLine('Scanner disconnected.')).toHaveAttribute('data-ui', expect.stringContaining('scan-status--off'));
    expect(statusLine('Scanner disconnected.')).not.toHaveAttribute('data-ui', expect.stringContaining('scan-status--idle'));
  });

  it('ticks the scan step after a manual scan is entered, without a reload', async () => {
    installBackend({ paired: false });
    renderPage();
    const region = await screen.findByRole('region', { name: 'Getting started' });
    expect(region.querySelector('li')?.textContent).not.toContain('(done)');

    const input = screen.getByLabelText(/barcode scanner input/i);
    fireEvent.change(input, { target: { value: '0123456789012' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      const row = screen.getByText('Scan something with the camera').closest('li');
      expect(row?.textContent).toContain('(done)');
    });
  });
});
