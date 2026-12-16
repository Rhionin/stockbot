// Last-known page data, kept in localStorage so a page can draw at once while
// the network load runs. Entries are keyed by signed-in user and active
// household, so one person's or household's data is never drawn for another.
// Any write, sign-out or household change drops the entry, so a reload after a
// change never shows the old state.

const PREFIX = 'stockbot:last-known:';
const STAMP_KEY = `${PREFIX}stamp`;
export const LAST_KNOWN_VERSION = 1;

const ANON_SCOPE = 'anon';
let scope = ANON_SCOPE;

export interface LastKnown<T> {
  data: T;
  savedAt: number;
}

interface Stored {
  v: number;
  savedAt: number;
  data: unknown;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function keyFor(scopeKey: string, name: string): string {
  return `${PREFIX}${scopeKey}:${name}`;
}

export function scopeKeyFor(userId: string | null | undefined, householdId: string | null | undefined): string {
  if (!userId) return ANON_SCOPE;
  return `${encodeURIComponent(userId)}:${encodeURIComponent(householdId ?? '')}`;
}

function removeWhere(match: (key: string) => boolean): void {
  const store = storage();
  if (store === null) return;
  const doomed: string[] = [];
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index);
    if (key !== null && key.startsWith(PREFIX) && key !== STAMP_KEY && match(key)) doomed.push(key);
  }
  for (const key of doomed) store.removeItem(key);
}

// The stamp changes on every clear. A load that began before a clear sees a
// different stamp when it finishes and does not save its (older) answer.
export function lastKnownStamp(): string {
  return storage()?.getItem(STAMP_KEY) ?? '';
}

function bumpStamp(): void {
  try {
    storage()?.setItem(STAMP_KEY, `${Date.now()}:${Math.random().toString(36).slice(2)}`);
  } catch {
    // Storage full or blocked: nothing saved, nothing to go stale.
  }
}

export function setLastKnownScope(next: string): void {
  if (next === scope) return;
  clearLastKnownScope(scope);
  scope = next;
}

export function resetLastKnownScope(): void {
  scope = ANON_SCOPE;
}

export function clearLastKnownScope(scopeKey: string): void {
  const prefix = `${PREFIX}${scopeKey}:`;
  removeWhere((key) => key.startsWith(prefix));
  bumpStamp();
}

export function clearLastKnown(): void {
  clearLastKnownScope(scope);
}

export function clearAllLastKnown(): void {
  removeWhere(() => true);
  const store = storage();
  if (store !== null) {
    for (const key of Object.keys(store)) if (key.startsWith(PREF_PREFIX)) store.removeItem(key);
  }
  bumpStamp();
}

export function readLastKnown<T>(name: string, accept: (data: unknown) => data is T): LastKnown<T> | null {
  const store = storage();
  if (store === null) return null;
  const key = keyFor(scope, name);
  let parsed: Stored;
  try {
    const raw = store.getItem(key);
    if (raw === null) return null;
    parsed = JSON.parse(raw) as Stored;
  } catch {
    store.removeItem(key);
    return null;
  }
  if (parsed.v !== LAST_KNOWN_VERSION || typeof parsed.savedAt !== 'number' || !accept(parsed.data)) {
    store.removeItem(key);
    return null;
  }
  return { data: parsed.data, savedAt: parsed.savedAt };
}

// Saves only if nothing was cleared since `stamp` was read, and returns the
// saved time (or null when the save was skipped).
export function writeLastKnown(name: string, data: unknown, stamp: string): number | null {
  const store = storage();
  if (store === null || lastKnownStamp() !== stamp) return null;
  const savedAt = Date.now();
  try {
    store.setItem(keyFor(scope, name), JSON.stringify({ v: LAST_KNOWN_VERSION, savedAt, data } satisfies Stored));
  } catch {
    return null;
  }
  return savedAt;
}

// A small per-scope preference that, unlike page data, survives writes: the
// scan queue's direction is itself changed by writes, and a stale guess is
// corrected by the first server answer. Sign-out clears it with the rest.
const PREF_PREFIX = 'stockbot:last-known-pref:';

export function readLastKnownPref(name: string): string | null {
  try {
    return storage()?.getItem(`${PREF_PREFIX}${scope}:${name}`) ?? null;
  } catch {
    return null;
  }
}

export function writeLastKnownPref(name: string, value: string): void {
  try {
    storage()?.setItem(`${PREF_PREFIX}${scope}:${name}`, value);
  } catch {
    // Storage full or blocked: the next load just starts without a guess.
  }
}
