import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { notifyApiSuccess } from '@stockbot/shared/contract';
import App from './App';
import { resetStage1Client } from './api/client';

class FakeEventSource {
  addEventListener() {}
  close() {}
}

const account = {
  kind: 'account',
  user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
  memberships: [{ householdId: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
  households: [{ id: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
  activeHouseholdId: 'hh-1',
  operator: false,
};

const signedOut = { ...account, kind: 'signed_out', user: null, households: [], memberships: [], activeHouseholdId: null };
const scannerConfig = { stockInBarcode: 'STOCK_IN', stockOutBarcode: 'STOCK_OUT', currentMode: 'stock_out', connected: false };
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

function stubApi({ session = account, scannerReady = Promise.resolve() }: {
  session?: typeof account | typeof signedOut;
  scannerReady?: Promise<void>;
} = {}) {
  const scanPosts: unknown[] = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/auth/session') return json(session);
    if (url === '/api/auth/login') return json(account);
    if (url === '/api/scanner/config') {
      await scannerReady;
      return json(scannerConfig);
    }
    if (url === '/api/scans' && init?.method === 'POST') {
      scanPosts.push(JSON.parse(String(init.body)));
      return json({});
    }
    return json([]);
  });
  return scanPosts;
}

function stubCamera() {
  const stop = vi.fn();
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
  const detect = vi.fn().mockResolvedValue([]).mockResolvedValueOnce([{ rawValue: '0123456789012' }]);
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('BarcodeDetector', class { detect = detect; });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  return { getUserMedia, stop };
}

function stubShell() {
  vi.stubGlobal('StockbotShell', { platform: 'android', push: 'none' });
  vi.stubGlobal('ReactNativeWebView', { postMessage: vi.fn() });
}

describe('Android Quick scan', () => {
  afterEach(() => {
    notifyApiSuccess();
    resetStage1Client();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('uses the loaded direction for the first scan, and starts the camera only once', async () => {
    let releaseScannerConfig = () => {};
    const scannerReady = new Promise<void>((resolve) => { releaseScannerConfig = resolve; });
    const scans = stubApi({ scannerReady });
    const { getUserMedia, stop } = stubCamera();
    stubShell();
    window.history.replaceState(null, '', '/?quickScan=2&keep=1#queue');

    const app = render(<StrictMode><App /></StrictMode>);
    expect(await screen.findByRole('heading', { name: 'Scan queue' })).toBeVisible();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(window.location.search + window.location.hash).toBe('?keep=1#queue');

    await act(() => { releaseScannerConfig(); return scannerReady; });
    await waitFor(() => expect(scans).toEqual([expect.objectContaining({ barcode: '0123456789012', direction: 'stock_out' })]));
    expect(screen.getByRole('tab', { name: /^Stock out/ })).toHaveAttribute('aria-selected', 'true');
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Stop camera' }));
    expect(stop).toHaveBeenCalledTimes(1);
    app.unmount();
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Scan with camera' })).toBeVisible();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('keeps the launch pending through sign-in and offers manual entry when permission is denied', async () => {
    stubApi({ session: signedOut });
    const { getUserMedia } = stubCamera();
    getUserMedia.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    stubShell();
    window.history.replaceState(null, '', '/?quickScan=1');

    render(<App />);
    const form = await screen.findByRole('form', { name: 'Sign in' });
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?quickScan=1');
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: account.user.email } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'test-password' } });
    fireEvent.submit(form);

    expect(await screen.findByText(/Camera access was denied/)).toBeVisible();
    expect(screen.getByLabelText('Type a barcode')).toBeVisible();
    expect(window.location.search).toBe('');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('ignores the launch parameter in a regular browser', async () => {
    stubApi();
    const { getUserMedia } = stubCamera();
    window.history.replaceState(null, '', '/?quickScan=1');

    render(<App />);

    expect(await screen.findByRole('button', { name: 'Scan with camera' })).toBeVisible();
    expect(window.location.search).toBe('');
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});
