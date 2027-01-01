import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSession, Device } from '@stockbot/shared/contract';
import { ToastHost } from '@stockbot/ui/primitives';
import { resetStage1Client } from '../../api/client';
import { HouseholdSessionContext } from '../auth/householdSession';
import { DevicesPage } from './DevicesPage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Pending = { resolve: (response: Response) => void; reject: (error: unknown) => void };

function pending(): { promise: Promise<Response>; control: Pending } {
  let control: Pending = { resolve: () => undefined, reject: () => undefined };
  const promise = new Promise<Response>((resolve, reject) => {
    control = { resolve, reject };
  });
  return { promise, control };
}

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onerror: ((event: Event) => void) | null = null;
  private readonly listeners: Array<(event: MessageEvent) => void> = [];

  constructor() {
    FakeEventSource.instances.push(this);
  }

  addEventListener(_type: string, listener: (event: MessageEvent) => void) {
    this.listeners.push(listener);
  }

  close() {
    return undefined;
  }

  hint() {
    for (const listener of this.listeners) listener({ data: JSON.stringify({ type: 'devices' }) } as MessageEvent);
  }
}

const device = (overrides: Partial<Device>): Device => ({
  id: 'hub',
  label: 'Kitchen hub',
  createdAt: '2026-04-01T00:00:00Z',
  lastSeenAt: '2026-04-02T00:00:00Z',
  revokedAt: null,
  kind: 'pi_hub',
  online: true,
  droppedTotal: 0,
  droppedCount: 0,
  defaultDirection: 'stock_out',
  inactivityRevertSeconds: 180,
  commitMode: 'queue',
  ...overrides,
});

const owner: AuthSession = {
  user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
  kind: 'account',
  memberships: [{ householdId: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
  households: [{ id: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null }],
  activeHouseholdId: 'hh-1',
  operator: false,
};

/** Every device read and write waits until the test answers it, in whatever order the test picks. */
function holdDeviceRequests() {
  const reads: Pending[] = [];
  const writes = new Map<string, Pending>();
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const held = pending();
    if (url === '/api/devices' && init?.method === undefined) {
      reads.push(held.control);
      return held.promise;
    }
    if (url.startsWith('/api/devices/') && (init?.method === 'PATCH' || init?.method === 'DELETE')) {
      writes.set(`${init.method} ${url}`, held.control);
      return held.promise;
    }
    return Promise.reject(new Error(url));
  }));
  const read = async (index: number) => {
    await waitFor(() => expect(reads.length).toBeGreaterThan(index));
    return reads[index]!;
  };
  const write = async (key: string) => {
    await waitFor(() => expect(writes.has(key)).toBe(true));
    return writes.get(key)!;
  };
  return { reads, read, write };
}

const answer = async (request: Pending, response: Response) => {
  await act(async () => { request.resolve(response); });
};

const liveHint = async () => {
  await act(async () => { FakeEventSource.instances.at(-1)?.hint(); });
};

const rowOf = (name: string) => {
  const row = screen.getByText(name).closest('li');
  if (row === null) throw new Error(`missing row ${name}`);
  return row;
};

const immediateIn = (row: HTMLElement) =>
  within(row).getByRole('radio', { name: /Adjust stock immediately for known items/ });

function renderDevices() {
  return render(
    <>
      <ToastHost />
      <MemoryRouter>
        <HouseholdSessionContext.Provider value={{ required: true, logout: vi.fn(), auth: owner, replaceAuth: vi.fn() }}>
          <DevicesPage />
        </HouseholdSessionContext.Provider>
      </MemoryRouter>
    </>,
  );
}

describe('DevicesPage with overlapping device reads', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    resetStage1Client();
  });

  it('keeps a saved scanner setting when a read that started before the save lands after it', async () => {
    const requests = holdDeviceRequests();
    renderDevices();
    const before = [device({})];
    await answer(await requests.read(0), json({ devices: before }));
    expect(await screen.findByText('Kitchen hub')).toBeVisible();

    await liveHint();
    const liveRead = await requests.read(1);

    fireEvent.click(immediateIn(rowOf('Kitchen hub')));
    await answer(await requests.write('PATCH /api/devices/hub'), json(device({ commitMode: 'immediate' })));
    expect(await screen.findByText('Scanner settings saved.')).toBeVisible();
    expect(immediateIn(rowOf('Kitchen hub'))).toBeChecked();

    await answer(liveRead, json({ devices: before }));
    expect(immediateIn(rowOf('Kitchen hub'))).toBeChecked();
  });

  it('keeps both saved settings when two devices are changed before either save answers', async () => {
    const requests = holdDeviceRequests();
    renderDevices();
    await answer(await requests.read(0), json({
      devices: [device({ id: 'hub', label: 'Kitchen hub' }), device({ id: 'shed', label: 'Shed hub' })],
    }));
    expect(await screen.findByText('Shed hub')).toBeVisible();

    fireEvent.click(immediateIn(rowOf('Kitchen hub')));
    fireEvent.click(immediateIn(rowOf('Shed hub')));
    const kitchenSave = await requests.write('PATCH /api/devices/hub');
    const shedSave = await requests.write('PATCH /api/devices/shed');
    await answer(kitchenSave, json(device({ id: 'hub', label: 'Kitchen hub', commitMode: 'immediate' })));
    await answer(shedSave, json(device({ id: 'shed', label: 'Shed hub', commitMode: 'immediate' })));

    expect(immediateIn(rowOf('Kitchen hub'))).toBeChecked();
    expect(immediateIn(rowOf('Shed hub'))).toBeChecked();
  });

  it('keeps a rename when an earlier read answers after the reload that follows it', async () => {
    const requests = holdDeviceRequests();
    renderDevices();
    const before = [device({})];
    await answer(await requests.read(0), json({ devices: before }));
    expect(await screen.findByText('Kitchen hub')).toBeVisible();

    await liveHint();
    const liveRead = await requests.read(1);

    fireEvent.click(within(rowOf('Kitchen hub')).getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Porch hub' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const renamed = device({ label: 'Porch hub' });
    await answer(await requests.write('PATCH /api/devices/hub'), json(renamed));
    await answer(await requests.read(2), json({ devices: [renamed] }));
    expect(await screen.findByText('Porch hub')).toBeVisible();

    await answer(liveRead, json({ devices: before }));
    expect(screen.getByText('Porch hub')).toBeVisible();
    expect(screen.queryByText('Kitchen hub')).not.toBeInTheDocument();
  });

  it('keeps a disconnected hub gone when an earlier read answers after the reload that follows it', async () => {
    const requests = holdDeviceRequests();
    renderDevices();
    const kitchen = device({ id: 'hub', label: 'Kitchen hub' });
    const before = [kitchen, device({ id: 'shed', label: 'Shed hub', queued: 0 })];
    await answer(await requests.read(0), json({ devices: before }));
    expect(await screen.findByText('Shed hub')).toBeVisible();

    await liveHint();
    const liveRead = await requests.read(1);

    fireEvent.click(within(rowOf('Shed hub')).getByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect hub' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await answer(await requests.write('DELETE /api/devices/shed'), json({}));
    await answer(await requests.read(2), json({ devices: [kitchen] }));
    await waitFor(() => expect(screen.queryByText('Shed hub')).not.toBeInTheDocument());

    await answer(liveRead, json({ devices: before }));
    expect(screen.queryByText('Shed hub')).not.toBeInTheDocument();
    expect(screen.getByText('Kitchen hub')).toBeVisible();
  });

  it('shows no load error when an older read fails after a newer one succeeded', async () => {
    const requests = holdDeviceRequests();
    renderDevices();
    await answer(await requests.read(0), json({ devices: [device({})] }));
    expect(await screen.findByText('Kitchen hub')).toBeVisible();

    await liveHint();
    const olderRead = await requests.read(1);
    await liveHint();
    await answer(await requests.read(2), json({ devices: [device({ label: 'Porch hub' })] }));
    expect(await screen.findByText('Porch hub')).toBeVisible();

    await answer(olderRead, json({ error: 'busy', code: 'internal' }, 500));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Porch hub')).toBeVisible();
  });

  it('still shows the load error when the newest read fails', async () => {
    const requests = holdDeviceRequests();
    renderDevices();
    await answer(await requests.read(0), json({ error: 'busy', code: 'internal' }, 500));
    expect(await screen.findByRole('alert')).toBeVisible();
  });
});
