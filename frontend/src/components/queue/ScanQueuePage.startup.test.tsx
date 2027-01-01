import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { AuthSession } from '@stockbot/shared/contract';
import type { ScanEntry } from '@stockbot/shared/types';
import { ScanQueuePage } from './ScanQueuePage';
import { HouseholdSessionContext } from '../auth/householdSession';
import { installFakeBackend, type FakeBackend } from '../../test/fakeBackend';

// Each request to the hosted server costs a round trip, so the first screen
// asks for each thing once.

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

const entry = (id: string, barcode: string, status: ScanEntry['status']): ScanEntry => ({
  id, userId: 'user-1', barcode, scannedAt: '2026-03-20T10:00:00Z', direction: 'stock_out', unitCount: 1,
  expiresAt: null, status, productId: null, committedAt: null, createdAt: '2026-03-20T10:00:00Z',
});

function finishedHousehold(): FakeBackend {
  return installFakeBackend()
    .scans([entry('s-pending', '111', 'pending'), entry('s-flagged', '222', 'flagged')])
    .on('GET', '/api/scans/history', [entry('s-old', '999', 'committed')])
    .on('GET', '/api/devices', { devices: [{ id: 'd-1', kind: 'esp32_scanner', revokedAt: null }] })
    .on('GET', '/api/households/h-1/kroger-app', { configured: true, status: 'ok', canManage: true })
    .on('GET', '/api/inventory', [{ item: { productId: 'p' }, instanceCount: 1 }] as never)
    .on('GET', '/api/settings/supply', { opening: false });
}

const renderPage = () => render(
  <HouseholdSessionContext.Provider value={{ required: false, logout: () => undefined, auth: session, replaceAuth: () => undefined }}>
    <ScanQueuePage />
  </HouseholdSessionContext.Provider>,
);

const gets = (backend: FakeBackend) => backend.requests.filter((req) => req.method === 'GET');

describe('ScanQueuePage first load', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal('EventSource', QuietEventSource);
  });

  it('loads pending and flagged scans with one queue request', async () => {
    const backend = finishedHousehold();
    renderPage();

    expect(await screen.findByRole('article', { name: /^Scan 111(,|$)/ })).toBeInTheDocument();
    const queueLoads = gets(backend).filter((req) => req.path === '/api/scans');
    expect(queueLoads).toHaveLength(1);
    expect(queueLoads[0]?.query.has('status')).toBe(false);
  });

  it('asks for nothing twice, and a finished checklist asks for nothing on the next visit', async () => {
    const first = finishedHousehold();
    const firstVisit = renderPage();
    await screen.findByRole('article', { name: /^Scan 111(,|$)/ });
    await vi.waitFor(() => expect(gets(first).some((req) => req.path === '/api/households/h-1/kroger-app')).toBe(true));
    firstVisit.unmount();

    const backend = finishedHousehold();
    renderPage();
    await screen.findByRole('article', { name: /^Scan 111(,|$)/ });
    await vi.waitFor(() => expect(gets(backend).some((req) => req.path === '/api/inventory')).toBe(true));

    const asked = gets(backend).map((req) => req.url);
    expect(asked.filter((url, index) => asked.indexOf(url) !== index)).toEqual([]);
    const paths = gets(backend).map((req) => req.path);
    expect(paths).not.toContain('/api/scans/history');
    expect(paths).not.toContain('/api/households/h-1/kroger-app');
  });
});
