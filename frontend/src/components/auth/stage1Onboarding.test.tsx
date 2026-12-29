import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { InviteAcceptPage } from './InviteAcceptPage';
import { SetupPage } from './SetupPage';

const PM_HOUSEHOLD_RESTOCK_LABELS = [
  'New items restock automatically',
  'Ask before restocking new items',
  'Ask before restocking, and hold until you answer',
] as const;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('setup and invites', () => {
  it('creates the first account from the setup code', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/setup' && init?.method === 'POST') {
        bodies.push(JSON.parse(String(init.body)));
        return Promise.resolve(json({}));
      }
      if (url === '/api/config') return Promise.resolve(json({ live: 'sse', minClientVersion: { expo: '1' }, appBaseUrl: 'https://app.example' }));
      return Promise.reject(new Error(url));
    }));
    render(<SetupPage />);
    fireEvent.change(screen.getByLabelText(/^Setup code/), { target: { value: 'setup-code' } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Ada' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'long-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save account' }));
    expect(await screen.findByRole('status')).toHaveTextContent('The account is ready. Sign in at https://app.example.');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', 'https://app.example');
    expect(bodies[0]).toEqual({ setupCode: 'setup-code', name: 'Ada', email: 'ada@example.com', password: 'long-password' });
  });

  it('shows the setup sentence, not the sign-in one, for a wrong or expired code', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/setup' && init?.method === 'POST') {
        return Promise.resolve(json({ error: "Stockbot couldn't find that. It may have been removed.", code: 'not_found' }, 404));
      }
      return Promise.reject(new Error(String(input)));
    }));
    render(<SetupPage />);
    fireEvent.change(screen.getByLabelText(/^Setup code/), { target: { value: 'wrong-code' } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Ada' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'long-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That setup code is wrong or has expired.');
    expect(screen.queryByText(/username or password/)).not.toBeInTheDocument();
  });

  it('shows the setup sentence when a failed setup has no error body', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 400 }))));
    render(<SetupPage />);
    fireEvent.change(screen.getByLabelText(/^Setup code/), { target: { value: 'wrong-code' } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Ada' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'long-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That setup code is wrong or has expired.');
  });

  it('links back to sign-in on this origin when the server has no public address', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/setup' && init?.method === 'POST') return Promise.resolve(json({}));
      if (url === '/api/config') return Promise.reject(new Error('offline'));
      return Promise.reject(new Error(url));
    }));
    render(<SetupPage />);
    fireEvent.change(screen.getByLabelText(/^Setup code/), { target: { value: 'setup-code' } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Ada' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'long-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save account' }));
    expect(await screen.findByRole('status')).toHaveTextContent('The account is ready. Sign-in is not set up on this server yet.');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/');
  });

  it('accepts a start-household invite with the restock question', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/invites/preview') {
        return Promise.resolve(json({ kind: 'start_household', role: 'owner', expiresAt: '2026-05-01T00:00:00Z' }));
      }
      if (url === '/api/auth/session') {
        return Promise.resolve(json({ user: null, kind: 'signed_out', memberships: [], households: [], activeHouseholdId: null, operator: false }));
      }
      if (url === '/api/invites/accept') {
        bodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(json({
          user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
          kind: 'account',
          memberships: [],
          households: [],
          activeHouseholdId: 'hh-1',
          operator: false,
          householdId: 'hh-1',
          name: 'Pantry',
          role: 'owner',
        }));
      }
      return Promise.reject(new Error(url));
    }));
    render(
      <MemoryRouter initialEntries={['/invite/start-code']}>
        <Routes>
          <Route path="/invite/:code" element={<InviteAcceptPage />} />
          <Route path="/" element={<h1>Home</h1>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Start a household' })).toBeVisible();
    for (const label of PM_HOUSEHOLD_RESTOCK_LABELS) {
      expect(screen.getByLabelText(label, { exact: true })).toBeInTheDocument();
    }
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Ada' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'long-password' } });
    fireEvent.change(screen.getByLabelText(/^Household name/), { target: { value: 'Pantry' } });
    fireEvent.click(screen.getByLabelText('Ask before restocking new items'));
    fireEvent.click(screen.getByRole('button', { name: 'Create household' }));
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeVisible();
    expect(bodies[0]).toMatchObject({
      code: 'start-code',
      account: { name: 'Ada', email: 'ada@example.com', password: 'long-password' },
      household: { name: 'Pantry', restockMode: 'ask_restock' },
    });
  });

  it('lets a signed-in account start a household from an invite', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/invites/preview') {
        return Promise.resolve(json({ kind: 'start_household', role: 'owner', expiresAt: '2026-05-01T00:00:00Z' }));
      }
      if (url === '/api/invites/accept') {
        bodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(json({
          user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
          kind: 'account',
          memberships: [],
          households: [],
          activeHouseholdId: 'hh-2',
          operator: false,
          householdId: 'hh-2',
          name: 'Cabin',
          role: 'owner',
        }));
      }
      return Promise.reject(new Error(url));
    }));
    const onAccepted = vi.fn();
    render(
      <MemoryRouter>
        <InviteAcceptPage code="start-2" signedIn onAccepted={onAccepted} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Start a household' })).toBeVisible();
    for (const label of PM_HOUSEHOLD_RESTOCK_LABELS) {
      expect(screen.getByLabelText(label, { exact: true })).toBeInTheDocument();
    }
    expect(screen.queryByLabelText(/^Email/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Household name/), { target: { value: 'Cabin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create household' }));
    await waitFor(() => expect(onAccepted).toHaveBeenCalled());
    expect(bodies[0]).toEqual({ code: 'start-2', household: { name: 'Cabin', restockMode: 'auto' } });
  });
});
