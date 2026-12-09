import { describe, expect, it } from 'vitest';
import type { HistoryView } from '@stockbot/shared/types';
import { buildSeries } from './stockSeries';

const NOW = new Date('2026-12-08T12:00:00Z');

function move(id: string, direction: 'in' | 'out', quantity: number, at: string) {
  return { id, itemId: 'i', direction, quantity, at, source: 'manual', productId: 'p', productName: 'Beans' } as const;
}

function view(overrides: Partial<HistoryView> = {}): HistoryView {
  return {
    kind: 'product',
    id: 'i',
    productId: 'p',
    shelved: false,
    name: 'Beans',
    detail: '',
    onHand: 3,
    pace: {
      known: true,
      daysBetweenUses: 10,
      daysLeft: 30,
      daysLeftKnown: true,
      usesSoFar: 4,
      usesNeeded: 3,
      windowStart: '2026-10-07T00:00:00Z',
      windowDays: 62,
      windowCount: 6,
      sparkline: [],
    },
    reason: { kind: 'rate', buy: 2, target: 5, onHand: 3, months: 3 },
    moves: [
      move('a', 'in', 6, '2026-10-08T00:00:00Z'),
      move('b', 'out', 1, '2026-11-01T00:00:00Z'),
      move('c', 'out', 2, '2026-11-20T00:00:00Z'),
    ],
    ...overrides,
  } as HistoryView;
}

describe('buildSeries', () => {
  it('has nothing to draw without moves', () => {
    expect(buildSeries(view({ moves: [] }), NOW)).toBeNull();
  });

  it('rebuilds each level from today’s count', () => {
    const series = buildSeries(view(), NOW);
    expect(series?.events.map((event) => event.level)).toEqual([6, 5, 3]);
    expect(series?.startLevel).toBe(0);
  });

  it('stays right when older moves were cut off', () => {
    const series = buildSeries(view({ moves: view().moves.slice(1) }), NOW);
    expect(series?.startLevel).toBe(6);
    expect(series?.events.at(-1)?.level).toBe(3);
  });

  it('starts at the pace window and forecasts the run-out day', () => {
    const series = buildSeries(view(), NOW);
    expect(series?.start).toBe(Date.parse('2026-10-07T00:00:00Z'));
    expect(series?.tail?.outAt).toBeGreaterThan(NOW.getTime());
    expect(series?.tail?.level).toBeLessThanOrEqual(3);
  });

  it('draws no forecast while the pace is unknown', () => {
    const learning = view();
    learning.pace = { known: false, daysLeftKnown: false, usesSoFar: 1, usesNeeded: 3, sparkline: [] };
    expect(buildSeries(learning, NOW)?.tail).toBeNull();
  });

  it('leaves headroom above the target on the axis', () => {
    const series = buildSeries(view(), NOW);
    expect(series?.yMax).toBeGreaterThan(5);
    expect((series?.yMax ?? 0) % (series?.yStep ?? 1)).toBe(0);
  });

  it('numbers the uses that count toward the rate, oldest first', () => {
    const counted = view();
    counted.pace = { ...counted.pace, trackingSince: '2026-10-07T00:00:00Z' };
    const series = buildSeries(counted, NOW);
    expect(series?.events.map((event) => event.count)).toEqual([undefined, 1, 2]);
    expect(series?.windowFrom).toBe(Date.parse('2026-10-07T00:00:00Z'));
  });

  it('counts nothing before tracking began', () => {
    const early = view({ moves: [move('a', 'out', 1, '2026-10-05T00:00:00Z'), ...view().moves.slice(1)] });
    early.pace = { ...early.pace, trackingSince: '2026-10-07T00:00:00Z' };
    const series = buildSeries(early, NOW);
    expect(series?.events.filter((event) => event.count !== undefined)).toHaveLength(2);
  });

  it('only draws digits when every counted use was one unit', () => {
    const counted = view();
    counted.pace = { ...counted.pace, trackingSince: '2026-10-07T00:00:00Z' };
    expect(buildSeries(counted, NOW)?.numbered).toBe(false);
    counted.moves = counted.moves.map((entry) => ({ ...entry, quantity: entry.direction === 'out' ? 1 : entry.quantity }));
    expect(buildSeries(counted, NOW)?.numbered).toBe(true);
  });

  it('draws no window while the pace is unknown', () => {
    const learning = view();
    learning.pace = { known: false, daysLeftKnown: false, usesSoFar: 1, usesNeeded: 3, sparkline: [] };
    expect(buildSeries(learning, NOW)?.windowFrom).toBeNull();
  });
});
