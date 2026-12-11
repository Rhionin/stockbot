import { describe, expect, it } from 'vitest';
import { keyedByOccurrence } from './indexed';

describe('keyedByOccurrence', () => {
  it('keeps the key of a unique item as it is', () => {
    expect(keyedByOccurrence(['a', 'b'], (item) => item)).toEqual([
      { key: 'a', item: 'a' },
      { key: 'b', item: 'b' },
    ]);
  });

  it('numbers repeats from the second, whatever sits between them', () => {
    const keys = keyedByOccurrence(['a', 'b', 'a', 'a'], (item) => item).map((entry) => entry.key);
    expect(keys).toEqual(['a', 'b', 'a#2', 'a#3']);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('skips a numbered key that another item already has as its own', () => {
    const keys = keyedByOccurrence(['a#2', 'a', 'a'], (item) => item).map((entry) => entry.key);
    expect(keys).toEqual(['a#2', 'a', 'a#3']);
  });

  it('keys by what the caller picks from the item', () => {
    const rows = [{ id: 'x', n: 1 }, { id: 'x', n: 2 }];
    expect(keyedByOccurrence(rows, (row) => row.id).map((entry) => entry.key)).toEqual(['x', 'x#2']);
  });
});
