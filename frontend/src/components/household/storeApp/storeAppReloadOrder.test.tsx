import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nth } from '@stockbot/shared/indexed';
import { krogerAppCopy } from '@stockbot/shared/krogerAppCopy';
import type { KrogerApp, KrogerAppGetResponse } from '@stockbot/shared/types';
import { StoreAppSection } from './StoreAppSection';

interface Held<T> { resolve: (value: T) => void; reject: (reason: unknown) => void; promise: Promise<T> }

const hold = <T,>(): Held<T> => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { resolve, reject, promise };
};

const api = vi.hoisted(() => ({ loads: [] as Held<KrogerAppGetResponse>[] }));

vi.mock('../../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/client')>();
  return {
    ...actual,
    listProviders: () => Promise.resolve([]),
    getKrogerApp: () => {
      const held = hold<KrogerAppGetResponse>();
      api.loads.push(held);
      return held.promise;
    },
    postKrogerAppTest: () => Promise.resolve({ ok: true }),
    deleteKrogerApp: () => Promise.resolve(notSetUpApp),
  };
});

const connectedApp: KrogerApp = {
  configured: true,
  clientIdLast4: '9999',
  redirectUri: 'https://app.example/cb',
  modality: 'PICKUP',
  productAccess: 'unknown',
  status: 'connected',
  canManage: true,
};

const notSetUpApp: KrogerApp = {
  ...connectedApp,
  configured: false,
  clientIdLast4: null,
  status: 'not_set_up',
};

async function answer(index: number, app: KrogerApp) {
  await vi.waitFor(() => expect(api.loads.length).toBeGreaterThan(index));
  const held = nth(api.loads, index);
  await act(async () => { held.resolve(app); await held.promise; });
}

async function fail(index: number) {
  const held = nth(api.loads, index);
  await act(async () => { held.reject(new TypeError('Failed to fetch')); await held.promise.catch(() => undefined); });
}

// Starts reload A with Test again, then reload B by removing the app, with both still waiting.
async function startTwoReloads() {
  render(<MemoryRouter><StoreAppSection householdId="hh-1" householdName="Home" isAdmin /></MemoryRouter>);
  await answer(0, connectedApp);
  expect(await screen.findByText(krogerAppCopy.rowConnected)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: krogerAppCopy.menuMore }));
  fireEvent.click(screen.getByRole('menuitem', { name: krogerAppCopy.menuTest }));
  await vi.waitFor(() => expect(api.loads).toHaveLength(2));

  fireEvent.click(screen.getByRole('button', { name: krogerAppCopy.menuMore }));
  fireEvent.click(screen.getByRole('menuitem', { name: krogerAppCopy.menuRemove }));
  const dialog = await screen.findByRole('dialog', { name: krogerAppCopy.rmTitle });
  fireEvent.click(within(dialog).getByRole('button', { name: krogerAppCopy.rmConfirm }));
  await vi.waitFor(() => expect(api.loads).toHaveLength(3));
}

afterEach(() => {
  api.loads = [];
});

describe('StoreAppSection reloads that finish out of order', () => {
  it('keeps the newer store app state when an older reload answers last', async () => {
    await startTwoReloads();

    await answer(2, notSetUpApp);
    expect(screen.queryByRole('button', { name: krogerAppCopy.menuMore })).toBeNull();

    await answer(1, connectedApp);
    expect(screen.getByText(krogerAppCopy.rowNotSetUp)).toBeInTheDocument();
    expect(screen.queryByText(krogerAppCopy.rowConnected)).toBeNull();
  });

  it('keeps the loaded row when an older reload fails last', async () => {
    await startTwoReloads();

    await answer(2, notSetUpApp);
    await fail(1);

    expect(screen.getByText(krogerAppCopy.rowNotSetUp)).toBeInTheDocument();
    expect(screen.queryByText(krogerAppCopy.rowLoadFailed)).toBeNull();
  });
});

describe('StoreAppSection opened at #store-app', () => {
  const renderSection = () => render(
    <MemoryRouter><StoreAppSection householdId="hh-1" householdName="Home" isAdmin /></MemoryRouter>,
  );

  it('scrolls to the section and focuses its heading once the store app has loaded', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    window.location.hash = '#store-app';
    try {
      renderSection();
      await answer(0, connectedApp);
      const heading = await screen.findByRole('heading', { name: krogerAppCopy.rowTitle });
      await vi.waitFor(() => expect(heading).toHaveFocus());
      expect(scroll.mock.contexts).toContain(heading.closest('section'));
    } finally {
      scroll.mockRestore();
      window.location.hash = '';
    }
  });

  it('leaves focus alone when the page was opened without the hash', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      renderSection();
      await answer(0, connectedApp);
      expect(await screen.findByText(krogerAppCopy.rowConnected)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: krogerAppCopy.rowTitle })).not.toHaveFocus();
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      scroll.mockRestore();
    }
  });
});
