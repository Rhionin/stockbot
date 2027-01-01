import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
});
