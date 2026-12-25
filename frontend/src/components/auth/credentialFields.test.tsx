import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AccountLoginPage } from './AccountLoginPage';
import { InviteAcceptPage } from './InviteAcceptPage';
import { ResetPasswordPage } from './ResetPasswordPage';
import { SetupPage } from './SetupPage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function expectPlainField(field: HTMLElement, autocomplete: string) {
  expect(field).toHaveAttribute('autocomplete', autocomplete);
  expect(field).toHaveAttribute('autocapitalize', 'none');
  expect(field).toHaveAttribute('autocorrect', 'off');
  expect(field).toHaveAttribute('spellcheck', 'false');
}

function expectToggleWorks(field: HTMLElement) {
  const toggle = screen.getByRole('button', { name: 'Toggle password visibility' });
  expect(toggle).not.toHaveAttribute('tabindex', '-1');
  expect(field).toHaveAttribute('type', 'password');
  fireEvent.click(toggle);
  expect(field).not.toHaveAttribute('type', 'password');
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(toggle);
  expect(field).toHaveAttribute('type', 'password');
}

describe('credential fields', () => {
  it('sign-in', () => {
    render(<AccountLoginPage onSignedIn={vi.fn()} />);
    expectPlainField(screen.getByLabelText(/^Email/), 'username');
    const password = screen.getByLabelText(/^Password/);
    expectPlainField(password, 'current-password');
    expectToggleWorks(password);
  });

  it('setup', () => {
    render(<SetupPage />);
    expectPlainField(screen.getByLabelText(/^Email/), 'username');
    const password = screen.getByLabelText(/^Password/);
    expectPlainField(password, 'new-password');
    expectToggleWorks(password);
  });

  it('reset', () => {
    render(<MemoryRouter><ResetPasswordPage code="abc" /></MemoryRouter>);
    const password = screen.getByLabelText(/^New password/);
    expectPlainField(password, 'new-password');
    expectToggleWorks(password);
  });

  it('invite accept', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/invites/preview') return Promise.resolve(json({ kind: 'start_household', role: 'owner', expiresAt: '2030-01-01T00:00:00Z' }));
      if (url === '/api/auth/session') return Promise.resolve(json({ user: null, kind: 'signed_out', memberships: [], households: [], activeHouseholdId: null, operator: false }));
      return Promise.reject(new Error(url));
    }));
    render(<MemoryRouter initialEntries={['/invite/abc']}><InviteAcceptPage code="abc" /></MemoryRouter>);
    const email = await screen.findByLabelText(/^Email/);
    expectPlainField(email, 'email');
    const password = screen.getByLabelText(/^Password/);
    expectPlainField(password, 'new-password');
    expectToggleWorks(password);
  });
});
