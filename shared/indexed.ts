/**
 * Reads `items[index]` where the surrounding loop bounds guarantee the slot
 * exists. `noUncheckedIndexedAccess` types a bare read as `T | undefined`; a
 * miss here is a programming error, so it throws rather than returning
 * `undefined` or hiding behind a non-null assertion.
 */
export function lookup<T>(record: Readonly<Record<string, T>>, key: string): T {
  const value = record[key];
  if (value === undefined) {
    throw new RangeError(`Expected an entry named "${key}".`);
  }
  return value;
}

/** The array form of {@link lookup}. */
export function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new RangeError(`Expected an item at position ${index} of ${items.length}.`);
  }
  return item;
}
