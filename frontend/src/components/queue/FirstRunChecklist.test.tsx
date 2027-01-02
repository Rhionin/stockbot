import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FirstRunChecklist } from './FirstRunChecklist';
import { installFakeBackend, type FakeBackend } from '../../test/fakeBackend';

const KROGER_APP = '/api/households/h-1/kroger-app';

const scanner = { id: 'd-1', kind: 'esp32_scanner', revokedAt: null };
const kroger = (configured: boolean) => ({ configured, status: 'ok', canManage: true });

function emptyHousehold(): FakeBackend {
  return installFakeBackend()
    .on('GET', '/api/scans/history', [])
    .on('GET', '/api/devices', { devices: [] })
    .on('GET', KROGER_APP, kroger(false));
}

const step = (name: RegExp) => screen.findByText(name);
const isDone = (label: string) => screen.getByText(label).closest('li')?.textContent ?? '';

describe('FirstRunChecklist', () => {
  beforeEach(() => window.localStorage.clear());

  it('lists the four first steps for a new household', async () => {
    emptyHousehold();
    render(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={0} />);

    await step(/Scan something with the camera/);
    expect(screen.getByText('Add an item by hand')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Scanner setup' })).toHaveAttribute('href', '/devices');
    expect(screen.getByRole('link', { name: 'Store setup' })).toHaveAttribute('href', '/household#store-app');
    expect(isDone('Scan something with the camera')).not.toContain('(done)');
  });

  it('ticks the scan step once a scan is waiting in the queue', async () => {
    emptyHousehold();
    const { rerender } = render(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={0} />);
    await step(/Scan something with the camera/);
    rerender(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={1} />);
    expect(isDone('Scan something with the camera')).toContain('(done)');
  });

  it('ticks the item, scanner and store steps from the household state', async () => {
    emptyHousehold()
      .on('GET', '/api/inventory', [{ item: { productId: 'p' }, instanceCount: 1 }] as never)
      .on('GET', '/api/devices', { devices: [scanner] })
      .on('GET', KROGER_APP, kroger(true));
    render(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={0} />);

    await waitFor(() => expect(isDone('Add an item by hand')).toContain('(done)'));
    expect(isDone('Connect a scanner')).toContain('(done)');
    expect(isDone('Set up a store')).toContain('(done)');
    expect(isDone('Scan something with the camera')).not.toContain('(done)');
  });

  it('stays hidden after dismissing, and the choice is per household', async () => {
    emptyHousehold().on('GET', '/api/households/h-2/kroger-app', kroger(false));
    const first = render(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={0} />);
    await step(/Scan something with the camera/);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss checklist' }));
    expect(screen.queryByText('Add an item by hand')).not.toBeInTheDocument();
    first.unmount();

    render(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={0} />);
    expect(screen.queryByText('Add an item by hand')).not.toBeInTheDocument();

    render(<FirstRunChecklist householdId="h-2" userId="user-1" pendingScans={0} />);
    await step(/Add an item by hand/);
  });

  it('asks the server once per visit, not again when a scan arrives', async () => {
    const backend = emptyHousehold();
    const { rerender } = render(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={0} />);
    await step(/Scan something with the camera/);
    const loads = () => backend.requests.filter((req) => req.path === '/api/scans/history').length;
    expect(loads()).toBe(1);

    await act(async () => {
      rerender(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={1} />);
      await Promise.resolve();
    });
    expect(isDone('Scan something with the camera')).toContain('(done)');
    expect(loads()).toBe(1);
  });

  it('stops asking the server once every step is done', async () => {
    const backend = emptyHousehold()
      .on('GET', '/api/scans/history', [{ id: 's-1' }] as never)
      .on('GET', '/api/inventory', [{ item: { productId: 'p' }, instanceCount: 1 }] as never)
      .on('GET', '/api/devices', { devices: [scanner] })
      .on('GET', KROGER_APP, kroger(true));
    const first = render(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={0} />);
    const checklistCalls = () => backend.requests.filter((req) => req.path === '/api/devices' || req.path === KROGER_APP).length;
    await waitFor(() => expect(checklistCalls()).toBe(2));
    expect(screen.queryByRole('region', { name: 'Getting started' })).not.toBeInTheDocument();
    first.unmount();

    render(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={0} />);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    expect(checklistCalls()).toBe(2);
    expect(screen.queryByRole('region', { name: 'Getting started' })).not.toBeInTheDocument();
  });

  it('keeps showing an unfinished checklist on the next visit', async () => {
    const backend = emptyHousehold();
    const first = render(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={0} />);
    await step(/Scan something with the camera/);
    first.unmount();

    render(<FirstRunChecklist householdId="h-1" userId="user-1" pendingScans={0} />);
    await step(/Scan something with the camera/);
    expect(backend.requests.filter((req) => req.path === '/api/devices')).toHaveLength(2);
  });
});
