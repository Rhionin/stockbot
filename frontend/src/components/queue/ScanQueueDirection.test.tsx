import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { ScanQueuePage } from './ScanQueuePage';
import { readLastKnownPref } from '../../api/lastKnown';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  private readonly listeners = new Map<string, Array<(event: MessageEvent) => void>>();

  readonly url: string;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close() {}

  dispatch(type: string, payload: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(payload) } as MessageEvent);
  }
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const config = (currentMode: string) => json({ stockInBarcode: 'STOCK_IN', stockOutBarcode: 'STOCK_OUT', currentMode });

function stubServer(configAnswer: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/scanner/config')) return configAnswer();
    if (url.includes('/api/scans')) return Promise.resolve(json([]));
    return Promise.resolve(json([]));
  }));
}

const tab = (name: RegExp) => screen.getByRole('tab', { name });

describe('ScanQueuePage direction on load', () => {
  beforeEach(() => {
    localStorage.clear();
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('never selects Stock in while the server reports Stock out and nothing is saved', async () => {
    let release: (response: Response) => void = () => {};
    stubServer(() => new Promise<Response>((resolve) => { release = resolve; }));
    const selectedStockIn: boolean[] = [];
    const watcher = new MutationObserver(() => {
      const stockIn = screen.queryByRole('tab', { name: /^Stock in/ });
      if (stockIn?.getAttribute('aria-selected') === 'true') selectedStockIn.push(true);
    });
    watcher.observe(document.body, { subtree: true, attributes: true, childList: true });

    render(<ScanQueuePage />);
    expect(tab(/^Stock in/)).toHaveAttribute('aria-selected', 'false');
    expect(tab(/^Stock out/)).toHaveAttribute('aria-selected', 'false');

    await act(async () => { release(config('stock_out')); });
    await waitFor(() => expect(tab(/^Stock out/)).toHaveAttribute('aria-selected', 'true'));
    watcher.disconnect();

    expect(selectedStockIn).toEqual([]);
    expect(tab(/^Stock in/)).toHaveAttribute('aria-selected', 'false');
    expect(readLastKnownPref('scan-mode')).toBe('stock_out');
  });

  it('starts on a saved Stock out from the first render', async () => {
    localStorage.setItem('stockbot:last-known-pref:anon:scan-mode', 'stock_out');
    stubServer(() => new Promise<Response>(() => {}));
    render(<ScanQueuePage />);
    expect(tab(/^Stock out/)).toHaveAttribute('aria-selected', 'true');
    expect(tab(/^Stock in/)).toHaveAttribute('aria-selected', 'false');
  });

  it('corrects a stale saved Stock in to the server\'s Stock out', async () => {
    localStorage.setItem('stockbot:last-known-pref:anon:scan-mode', 'stock_in');
    stubServer(() => Promise.resolve(config('stock_out')));
    render(<ScanQueuePage />);
    expect(tab(/^Stock in/)).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(tab(/^Stock out/)).toHaveAttribute('aria-selected', 'true'));
    expect(readLastKnownPref('scan-mode')).toBe('stock_out');
  });

  it('keeps a mode pushed by the event stream over a slower older config answer', async () => {
    let release: (response: Response) => void = () => {};
    stubServer(() => new Promise<Response>((resolve) => { release = resolve; }));
    render(<ScanQueuePage />);
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
    const source = FakeEventSource.instances[0];
    await act(async () => { source?.dispatch('scanner_mode', { mode: 'stock_in' }); });
    await act(async () => { release(config('stock_out')); });
    await waitFor(() => expect(tab(/^Stock in/)).toHaveAttribute('aria-selected', 'true'));
    expect(tab(/^Stock out/)).toHaveAttribute('aria-selected', 'false');
  });
});
