import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSession } from '@stockbot/shared/contract';
import { HouseholdSessionContext } from '../auth/householdSession';
import { getOffAccount } from '../product/offAccount';
import { saveOffFields } from '../product/offClient';
import { OffAccountSetting } from './OffAccountSetting';

const PASSWORD = 'correct-horse-battery';

const session = (id: string): AuthSession => ({
  kind: 'account',
  user: { id, email: `${id}@example.com`, name: id },
  memberships: [],
  households: [],
  activeHouseholdId: null,
  operator: false,
});

const wrap = (id: string, children: ReactNode) => (
  <HouseholdSessionContext.Provider value={{ required: true, logout: () => {}, auth: session(id), replaceAuth: () => {} }}>
    {children}
  </HouseholdSessionContext.Provider>
);

let requests: { url: string; init?: RequestInit }[];
let goodLogin: boolean;

beforeEach(() => {
  window.localStorage.clear();
  requests = [];
  goodLogin = true;
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    requests.push({ url, init });
    if (url.includes('/cgi/session.pl')) {
      return Promise.resolve(new Response('', { status: goodLogin ? 200 : 403 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ status: 1, status_verbose: 'fields saved' })));
  }));
});

afterEach(() => vi.unstubAllGlobals());

const link = (username = 'ada', password = PASSWORD) => {
  fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: username } });
  fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Link account' }));
};

describe('OffAccountSetting', () => {
  it('links a good login and stores it for this user', async () => {
    render(wrap('u1', <OffAccountSetting />));
    expect(screen.getByLabelText(/^Password/)).toHaveAttribute('autocomplete', 'current-password');
    link();
    expect(await screen.findByText('Linked as ada')).toBeVisible();
    expect(getOffAccount('u1')).toEqual({ userId: 'ada', password: PASSWORD });
  });

  it('shows the error and stores nothing for a bad login', async () => {
    goodLogin = false;
    render(wrap('u1', <OffAccountSetting />));
    link();
    expect(await screen.findByText("That username or password didn't work.")).toBeVisible();
    expect(getOffAccount('u1')).toBeNull();
    expect(screen.queryByText(/Linked as/)).not.toBeInTheDocument();
  });

  it('unlinks and clears the store', async () => {
    render(wrap('u1', <OffAccountSetting />));
    link();
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink' }));
    expect(await screen.findByRole('button', { name: 'Link account' })).toBeVisible();
    expect(getOffAccount('u1')).toBeNull();
  });

  it("does not show another Stockbot user's link on the same device", async () => {
    const first = render(wrap('u1', <OffAccountSetting />));
    link();
    await screen.findByText('Linked as ada');
    first.unmount();
    render(wrap('u2', <OffAccountSetting />));
    expect(screen.getByRole('button', { name: 'Link account' })).toBeVisible();
    expect(screen.queryByText(/Linked as/)).not.toBeInTheDocument();
    expect(getOffAccount('u2')).toBeNull();
  });

  it('never sends the password to Stockbot, the console or an error', async () => {
    const logs: unknown[][] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { logs.push(args); });
    }
    render(wrap('u1', <OffAccountSetting />));
    link();
    await screen.findByText('Linked as ada');
    await saveOffFields({ userId: 'ada', password: PASSWORD }, '123', { product_name: 'Beans' }, 'openfoodfacts');
    goodLogin = false;
    const failure = await saveOffFields({ userId: 'ada', password: PASSWORD }, '1', {}, 'openfoodfacts')
      .then(() => null, (error: unknown) => error);
    expect(failure).toBeNull();

    expect(requests.length).toBeGreaterThanOrEqual(2);
    for (const { url } of requests) {
      const toOff = new URL(url, window.location.origin).host.startsWith('world.open');
      expect(toOff).toBe(true);
      expect(url).not.toContain(PASSWORD);
    }
    const stockbot = requests.filter(({ url }) => !new URL(url, window.location.origin).host.startsWith('world.open'));
    expect(stockbot).toHaveLength(0);
    expect(JSON.stringify(logs)).not.toContain(PASSWORD);
    await waitFor(() => expect(screen.getByText('Linked as ada')).toBeVisible());
    expect(document.body.innerHTML).not.toContain(PASSWORD);
    vi.restoreAllMocks();
  });

  it('keeps the password out of a failed link attempt', async () => {
    goodLogin = false;
    render(wrap('u1', <OffAccountSetting />));
    link();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain(PASSWORD);
    for (const { url, init } of requests) {
      expect(new URL(url).origin).toBe('https://world.openfoodfacts.org');
      expect(init?.credentials).toBeUndefined();
    }
  });
});
