import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTH_SESSION_PATH, type AuthSession } from '@stockbot/shared/contract';
import { installFakeBackend } from './fakeBackend';

const signedOut: AuthSession = {
  user: null,
  kind: 'signed_out',
  memberships: [],
  households: [],
  activeHouseholdId: null,
  operator: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fake backend typed routes', () => {
  // The @ts-expect-error lines are the lock: if a mapped path stops checking its reply,
  // the directive goes unused and `npm run typecheck` fails.
  it('rejects wrong-shaped replies on mapped paths at typecheck and serves the typed reply', async () => {
    const backend = installFakeBackend();
    // @ts-expect-error an AuthSession reply must have the contract shape
    backend.on('GET', AUTH_SESSION_PATH, { signedIn: true });
    // @ts-expect-error an inventory reply must be InventoryItem[]
    backend.on('GET', '/api/inventory', [{ id: 'item-1' }]);
    // @ts-expect-error a handler on a mapped path must return the contract shape
    backend.on('GET', '/api/products', () => [{ title: 'Oats' }]);
    backend.on('GET', '/api/history', { anyShape: true });
    backend.on('GET', AUTH_SESSION_PATH, signedOut);

    const reply = await fetch(AUTH_SESSION_PATH);
    expect(await reply.json()).toEqual(signedOut);
  });
});
