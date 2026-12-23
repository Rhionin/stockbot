import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthSession } from '@stockbot/shared/contract';
import { HouseholdSessionContext } from '../auth/householdSession';
import { AppMenu } from './AppMenu';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const renderMenu = (suggestions: { id: string }[] = []) => {
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/build') return Promise.resolve(jsonResponse({ commit: 'abc123def456' }));
    if (url === '/api/group-suggestions') return Promise.resolve(jsonResponse(suggestions));
    return Promise.reject(new Error(`Unexpected request: ${url}`));
  }));
  return render(
    <HouseholdSessionContext.Provider value={{
      required: false,
      logout: () => undefined,
      auth: accountSession(),
      replaceAuth: () => undefined,
    }}>
      <MemoryRouter initialEntries={['/shopping']}>
        <Routes>
          <Route path="/shopping" element={<AppMenu onCredentialsChanged={() => undefined} />} />
          <Route path="/diagnostics" element={<h1>Diagnostics</h1>} />
          <Route path="/inventory" element={<h1>Inventory</h1>} />
          <Route path="/households" element={<h1>Your households</h1>} />
        </Routes>
      </MemoryRouter>
    </HouseholdSessionContext.Provider>,
  );
};

const accountSession = (): AuthSession => ({
  kind: 'account',
  user: { id: 'user-1', email: 'owner@test.example', name: 'Owner' },
  memberships: [{ householdId: 'hh-test', name: 'Test Household', role: 'owner', deletedAt: null }],
  households: [{ id: 'hh-test', name: 'Test Household', role: 'owner', deletedAt: null }],
  activeHouseholdId: 'hh-test',
  operator: false,
});

describe('AppMenu', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not offer Kroger credential management in the menu', async () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await screen.findByRole('menuitem', { name: 'Diagnostics' });
    expect(screen.queryByRole('menuitem', { name: 'Manage Kroger connection' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Disconnect Kroger' })).not.toBeInTheDocument();
  });

  it('keeps diagnostics, settings, and the build stamp reachable', async () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Diagnostics' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeInTheDocument();
    const note = await screen.findByRole('note', { name: 'build abc123def456' });
    await waitFor(() => expect(note).toBeVisible());
  });

  it('shows the suggestion review entry when suggestions exist', async () => {
    renderMenu([{ id: 's-1' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Review 1 group suggestion' })).toBeInTheDocument();
  });

  it('updates the badge without opening the menu when suggestions change', async () => {
    let rows: { id: string }[] = [{ id: 's-1' }, { id: 's-2' }];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/build') return Promise.resolve(jsonResponse({ commit: 'abc' }));
      if (url === '/api/group-suggestions') return Promise.resolve(jsonResponse(rows));
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }));
    render(
      <HouseholdSessionContext.Provider value={{ required: false, logout: () => undefined, auth: accountSession(), replaceAuth: () => undefined }}>
        <MemoryRouter><AppMenu onCredentialsChanged={() => undefined} /></MemoryRouter>
      </HouseholdSessionContext.Provider>,
    );
    expect(await screen.findByRole('button', { name: 'Menu, 2 group suggestions' })).toBeInTheDocument();
    rows = [];
    window.dispatchEvent(new Event('stockbot:item-changed'));
    expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
    rows = [{ id: 's-3' }];
    window.dispatchEvent(new Event('stockbot:item-changed'));
    expect(await screen.findByRole('button', { name: 'Menu, 1 group suggestion' })).toBeInTheDocument();
  });

  it('keeps the last badge count when a refresh fails', async () => {
    let fail = false;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/build') return Promise.resolve(jsonResponse({ commit: 'abc' }));
      if (url === '/api/group-suggestions') {
        return Promise.resolve(fail ? jsonResponse({ error: 'boom' }, 500) : jsonResponse([{ id: 's-1' }, { id: 's-2' }]));
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }));
    render(
      <HouseholdSessionContext.Provider value={{ required: false, logout: () => undefined, auth: accountSession(), replaceAuth: () => undefined }}>
        <MemoryRouter><AppMenu onCredentialsChanged={() => undefined} /></MemoryRouter>
      </HouseholdSessionContext.Provider>,
    );
    expect(await screen.findByRole('button', { name: 'Menu, 2 group suggestions' })).toBeInTheDocument();
    fail = true;
    window.dispatchEvent(new Event('stockbot:item-changed'));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([u]) => String(u) === '/api/group-suggestions')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Menu, 2 group suggestions' }));
    await screen.findByRole('menuitem', { name: 'Review 2 group suggestions' });
    expect(screen.queryByText('Unable to load store settings.')).not.toBeInTheDocument();
  });

  it('offers Switch household and opens the households page', async () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.queryByRole('menuitem', { name: 'Other households' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch household' }));
    expect(await screen.findByRole('heading', { name: 'Your households' })).toBeVisible();
  });
});
