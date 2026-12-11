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

/**
 * Pairs each item with a React key built from its own data. Items that give the
 * same key text get a numbered suffix, so repeated rows stay distinct without
 * keying by position: the first keeps `key`, the second becomes `key#2`.
 */
export function keyedByOccurrence<T>(items: readonly T[], keyOf: (item: T) => string): { key: string; item: T }[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = keyOf(item);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { key: count === 1 ? base : `${base}#${count}`, item };
  });
}
