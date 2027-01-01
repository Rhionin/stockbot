import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSession } from '@stockbot/shared/contract';
import { resetStage1Client } from '../../api/client';
import { HouseholdSessionContext } from '../auth/householdSession';
import { HouseholdPage } from './HouseholdPage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

class QuietEventSource {
  onerror: ((event: Event) => void) | null = null;
  addEventListener() {}
  close() {}
}

function session(activeHouseholdId: string): AuthSession {
  return {
    user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
    kind: 'account',
    memberships: [
      { householdId: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null },
      { householdId: 'hh-2', name: 'Cabin', role: 'owner', deletedAt: null },
    ],
    households: [
      { id: 'hh-1', name: 'Pantry', role: 'owner', deletedAt: null },
      { id: 'hh-2', name: 'Cabin', role: 'owner', deletedAt: null },
    ],
    activeHouseholdId,
    operator: false,
  };
}

// A household API whose stored name for hh-1 can change between loads, as if another owner renamed it.
function stubHouseholdApi() {
  const state = { storedName: 'Pantry', householdReads: 0, refreshed: () => state.householdReads > 1 };
  const invite = { id: 'inv-1', email: null, role: 'member', createdBy: 'user-1', expiresAt: '2026-05-01T00:00:00Z', status: 'open' };
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (/\/kroger-app$/.test(url)) return Promise.resolve(json({ error: 'none' }, 404));
    if (url === '/api/stores') return Promise.resolve(json({ stores: [], defaultStoreId: null, lookupsEnabled: false, canConnect: false }));
    if (url.includes('/members/') && method === 'PATCH') return Promise.resolve(json({ userId: 'user-2', email: 'bea@example.com', role: 'owner' }));
    if (url.includes('/members')) {
      return Promise.resolve(json({ members: [
        { userId: 'user-1', email: 'ada@example.com', role: 'owner' },
        { userId: 'user-2', email: 'bea@example.com', role: 'member' },
      ] }));
    }
    if (url === '/api/invites' && method === 'POST') {
      return Promise.resolve(json({ id: 'inv-2', code: 'code', url: 'https://app.example/invite/code', email: null, role: 'member', expiresAt: '2026-06-01T00:00:00Z' }));
    }
    if (url.endsWith('/revoke')) return Promise.resolve(json({}));
    if (url === '/api/invites') return Promise.resolve(json({ invites: [invite] }));
    if (url === '/api/household/settings') return Promise.resolve(json({ restockMode: 'auto' }));
    if (url === '/api/households/hh-1') {
      state.householdReads += 1;
      return Promise.resolve(json({ id: 'hh-1', name: state.storedName, role: 'owner', deletedAt: null, purgeAt: null }));
    }
    if (url === '/api/households/hh-2') return Promise.resolve(json({ id: 'hh-2', name: 'Cabin', role: 'owner', deletedAt: null, purgeAt: null }));
    return Promise.reject(new Error(url));
  }));
  return state;
}

function page(auth: AuthSession) {
  return (
    <MemoryRouter>
      <HouseholdSessionContext.Provider value={{ required: true, logout: vi.fn(), auth, replaceAuth: vi.fn() }}>
        <HouseholdPage />
      </HouseholdSessionContext.Provider>
    </MemoryRouter>
  );
}

async function typeDraft(text: string) {
  await screen.findByText('bea@example.com');
  const field = screen.getByRole('textbox', { name: 'Household name' });
  fireEvent.change(field, { target: { value: text } });
  return field;
}

describe('Household name draft', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', QuietEventSource);
    resetStage1Client();
    window.sessionStorage.clear();
  });

  it('keeps the typed name when an invite is created', async () => {
    const api = stubHouseholdApi();
    render(page(session('hh-1')));
    const field = await typeDraft('Cupboard');
    fireEvent.click(screen.getByRole('button', { name: 'Create invite' }));
    expect(await screen.findByText(/Invite link: https:\/\/app.example\/invite\/code/)).toBeVisible();
    await waitFor(() => expect(api.refreshed()).toBe(true));
    expect(field).toHaveValue('Cupboard');
  });

  it('keeps the typed name when an invite is revoked', async () => {
    const api = stubHouseholdApi();
    render(page(session('hh-1')));
    const field = await typeDraft('Cupboard');
    fireEvent.click(screen.getByRole('button', { name: 'Revoke invite' }));
    await waitFor(() => expect(api.refreshed()).toBe(true));
    expect(field).toHaveValue('Cupboard');
  });

  it('keeps the typed name when a member is made an owner', async () => {
    const api = stubHouseholdApi();
    render(page(session('hh-1')));
    const field = await typeDraft('Cupboard');
    fireEvent.click(screen.getAllByRole('button', { name: 'Make owner' })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm role change for bea@example.com' }));
    await waitFor(() => expect(api.refreshed()).toBe(true));
    expect(field).toHaveValue('Cupboard');
  });

  it('keeps the typed name when a refresh brings a name another owner saved', async () => {
    const api = stubHouseholdApi();
    render(page(session('hh-1')));
    const field = await typeDraft('Cupboard');
    api.storedName = 'Larder';
    fireEvent.click(screen.getByRole('button', { name: 'Create invite' }));
    expect(await screen.findByRole('heading', { name: 'Larder', level: 2 })).toBeVisible();
    expect(field).toHaveValue('Cupboard');
  });

  it('drops the typed name when the active household changes', async () => {
    stubHouseholdApi();
    const { rerender } = render(page(session('hh-1')));
    await typeDraft('Cupboard');
    rerender(page(session('hh-2')));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Household name' })).toHaveValue('Cabin'));
  });
});
