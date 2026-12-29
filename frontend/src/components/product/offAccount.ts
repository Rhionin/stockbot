export interface OffAccount {
  userId: string;
  password: string;
}

const KEY_PREFIX = 'stockbot.offAccount.';

/** Stockbot user id used when the server has no sign-in (single-user mode). */
export const LOCAL_OFF_OWNER = 'local';

const keyFor = (owner: string) => `${KEY_PREFIX}${encodeURIComponent(owner)}`;

/**
 * The Open Food Facts login lives only in this device's localStorage, one entry
 * per Stockbot user. It is never sent to Stockbot's server or logged.
 */
export function getOffAccount(owner: string): OffAccount | null {
  try {
    const raw = window.localStorage.getItem(keyFor(owner));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return null;
    const { userId, password } = parsed as Record<string, unknown>;
    if (typeof userId !== 'string' || typeof password !== 'string' || userId === '') return null;
    return { userId, password };
  } catch {
    return null;
  }
}

export function setOffAccount(owner: string, account: OffAccount): void {
  window.localStorage.setItem(keyFor(owner), JSON.stringify({ userId: account.userId, password: account.password }));
}

export function clearOffAccount(owner: string): void {
  try {
    window.localStorage.removeItem(keyFor(owner));
  } catch {
    // Storage is unavailable; there is nothing stored to clear.
  }
}
