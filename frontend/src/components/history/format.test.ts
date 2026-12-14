import { describe, expect, it } from 'vitest';
import { nth } from '@stockbot/shared/indexed';
import { quantityLocked } from '@stockbot/shared/contract';
import {
  paceWhy,
  dayHeading, daysLeftLabel, deltaName, deltaText, directionWord, formatMoveClock, formatMoveWhen, formatPaceNumber,
  groupMovesByDay, ledgerEmptyCopy, learningLabel, moveTitle, onHandLabel, quantityPrompt, reasonLine, undoCopy,
} from './format';
import { paceReason } from '../../testFixtures/wire';

describe('history wording', () => {
  const now = new Date(2026, 9, 10, 15, 4, 0);

  it('rounds a pace to one decimal and keeps a whole number whole', () => {
    expect(formatPaceNumber(2.74)).toBe('2.7');
    expect(formatPaceNumber(3)).toBe('3');
  });

  it('names on hand, days left, and the comparison without shorthand', () => {
    expect(onHandLabel(0)).toBe('None on hand');
    expect(onHandLabel(1)).toBe('1 on hand');
    expect(onHandLabel(4)).toBe('4 on hand');
    expect(daysLeftLabel(1)).toBe('about 1 day left');
    expect(daysLeftLabel(11)).toBe('about 11 days left');
  });

  it('says how many uses it has seen while learning', () => {
    expect(learningLabel({ usesSoFar: 0, usesNeeded: 3 })).toBe('Learning your pace: 0 of 3 uses');
    expect(learningLabel({ usesSoFar: 2, usesNeeded: 3 })).toBe('Learning your pace: 2 of 3 uses');
    expect(learningLabel({})).toBe('Learning your pace: 0 of 3 uses');
  });

  it('writes why an item is or is not restocked without saying the app buys', () => {
    expect(reasonLine(undefined)).toBe('');
    expect(reasonLine(paceReason({ kind: 'rate', buy: 2, onHand: 3, months: 3 }))).toBe('2 more covers 3 months at your pace.');
    expect(reasonLine(paceReason({ kind: 'rate', buy: 0, onHand: 6, months: 1 }))).toBe('Enough for 1 month at your pace.');
    expect(reasonLine(paceReason({ kind: 'replace', buy: 1, onHand: 0, owed: 1 })))
      .toBe('Until your pace is known, what you use goes back on your list: 1 so far.');
    expect(reasonLine(paceReason({ kind: 'replace', buy: 0, onHand: 2, owed: 0 }))).toBe('Until your pace is known, what you use goes back on your list.');
    expect(reasonLine(paceReason({ kind: 'fixed', buy: 0, target: 4, onHand: 4 }))).toBe('You keep 4 on hand.');
    expect(reasonLine(paceReason({ kind: 'goal', buy: 2, onHand: 1 }))).toBe('2 more meets the group goal.');
    expect(reasonLine(paceReason({ kind: 'in_group', buy: 0, onHand: 1 }))).toBe('Restocked with its group.');
    expect(reasonLine(paceReason({ kind: 'dont_restock', buy: 0, onHand: 1 }))).toBe("Set to don't restock.");
    expect(reasonLine(paceReason({ kind: 'none', buy: 0, onHand: 0 }))).toBe('');
    for (const kind of ['rate', 'replace', 'fixed', 'goal', 'manual', 'in_group'] as const) {
      for (const buy of [0, 2]) expect(reasonLine(paceReason({ kind, buy, target: 4, onHand: 1, owed: 1, months: 3 }))).not.toMatch(/buying/i);
    }
  });

  it('dates a move so a weekday is not ambiguous', () => {
    expect(formatMoveWhen(new Date(2026, 9, 10, 8, 14, 0), now, 'scan')).toMatch(/^Today, .+scan$/);
    expect(formatMoveWhen(new Date(2026, 9, 9, 18, 42, 0), now, 'scan')).toMatch(/^Yesterday, .+scan$/);
    expect(formatMoveWhen(new Date(2026, 9, 10, 8, 14, 0), now, 'backfill')).toContain('Added when taking out');
    const at = '2026-10-18T16:40:00.000Z';
    const backfill = { source: 'backfill', direction: 'in', at, productId: 'prod-sour' };
    const pairedOut = { source: 'scan', direction: 'out', at, productId: 'prod-sour' };
    const otherProduct = { source: 'scan', direction: 'out', at, productId: 'prod-milk' };
    const otherTime = { source: 'scan', direction: 'out', at: '2026-10-17T16:40:00.000Z', productId: 'prod-sour' };
    const manualOut = { source: 'manual', direction: 'out', at, productId: 'prod-sour' };
    const scanIn = { source: 'scan', direction: 'in', at, productId: 'prod-sour' };
    const pair = [backfill, pairedOut, otherProduct, otherTime, manualOut, scanIn];
    expect(quantityLocked(backfill, [])).toBe(true);
    expect(quantityLocked(pairedOut, pair)).toBe(true);
    expect(quantityLocked(pairedOut, [pairedOut])).toBe(false);
    expect(quantityLocked(otherProduct, pair)).toBe(false);
    expect(quantityLocked(otherTime, pair)).toBe(false);
    expect(quantityLocked(manualOut, pair)).toBe(false);
    expect(quantityLocked(scanIn, pair)).toBe(false);
    expect(formatMoveClock(new Date(2026, 9, 10, 8, 14, 0), 'backfill')).toContain('Added when taking out');
    const older = formatMoveWhen(new Date(2026, 9, 8, 19, 20, 0), now, 'manual');
    expect(older).toContain('Oct');
    expect(older).toContain('8');
    expect(older).toContain('by hand');
  });

  it('groups a household ledger by calendar day, newest first', () => {
    const today = new Date(2026, 9, 10, 15, 0, 0);
    const earlier = new Date(2026, 9, 10, 8, 0, 0);
    const yesterday = new Date(2026, 9, 9, 18, 0, 0);
    const lastYear = new Date(2025, 11, 2, 9, 0, 0);
    const older = new Date(2026, 9, 8, 12, 0, 0);
    expect(dayHeading(today, now)).toBe('Today');
    expect(dayHeading(yesterday, now)).toBe('Yesterday');
    expect(dayHeading(older, now)).toBe(new Intl.DateTimeFormat(undefined, {
      weekday: 'long', month: 'long', day: 'numeric',
    }).format(older));
    expect(dayHeading(older, now)).not.toMatch(/2026/);
    expect(dayHeading(lastYear, now)).toContain('2025');
    expect(formatMoveClock(today, 'scan')).toMatch(/scan$/);
    expect(formatMoveClock(yesterday, 'manual')).toMatch(/by hand$/);
    expect(directionWord('in')).toBe('Stocked in');
    expect(directionWord('out')).toBe('Used');

    const groups = groupMovesByDay([
      { at: today.toISOString(), name: 'Milk' },
      { at: earlier.toISOString(), name: 'Oats' },
      { at: yesterday.toISOString(), name: 'Chickpeas' },
    ], now);
    expect(groups.map((group) => group.heading)).toEqual(['Today', 'Yesterday']);
    expect(nth(groups, 0).moves.map((move) => move.name)).toEqual(['Milk', 'Oats']);
    expect(nth(groups, 1).moves.map((move) => move.name)).toEqual(['Chickpeas']);
  });

  it('names an empty household history by the filter in use', () => {
    expect(ledgerEmptyCopy('all', '')).toBe('No stock moves yet. Stock something in or use something, and it shows up here.');
    expect(ledgerEmptyCopy('all', 'beans')).toBe('No moves match that search.');
    expect(ledgerEmptyCopy('in', '')).toBe('No stocked-in moves in this list.');
    expect(ledgerEmptyCopy('in', 'beans')).toBe('No stocked-in moves match that search.');
    expect(ledgerEmptyCopy('out', '')).toBe('No uses in this list.');
    expect(ledgerEmptyCopy('out', 'beans')).toBe('No uses match that search.');
  });

  it('labels the quantity change and the undo consequence', () => {
    expect(moveTitle('out', 2)).toBe('Used 2');
    expect(moveTitle('in', 6)).toBe('Stocked in 6');
    expect(deltaText('out', 2)).toBe('−2');
    expect(deltaName('in', 6)).toBe('6 stocked in');
    expect(quantityPrompt('out')).toBe('How many units were actually used?');
    expect(undoCopy('out', 2)).toEqual({
      title: 'Undo this use?',
      body: '2 units go back on the shelf. The pace is recalculated from the remaining history.',
      confirm: 'Undo this use',
    });
    expect(undoCopy('in', 1).body).toBe('1 unit leaves the shelf. The pace is recalculated from the remaining history.');
  });

  describe('paceWhy', () => {
    const known = {
      known: true, daysBetweenUses: 20.7, trackingSince: new Date(2026, 9, 7, 12).toISOString(), windowStart: new Date(2026, 9, 7, 12).toISOString(), windowDays: 62.1, windowCount: 3,
    };

    it('shows the sum behind a known rate, dated from when tracking began', () => {
      const why = paceWhy(known, 6);
      expect(why.title).toBe('How 20.7 days was worked out');
      expect(why.lead).toBe('You used 3 in the 62.1 days since Oct 7, when tracking began.');
      expect(why.sum).toEqual({ work: '62.1 days ÷ 3', result: '= 20.7 days' });
      expect(why.rule).toBe('Every use counts. Looks back up to 6 months, so the rate settles as history grows.');
    });

    it('says the last N days once the window is shorter than the history', () => {
      const why = paceWhy({ ...known, trackingSince: '2026-01-01T00:00:00Z', windowDays: 90 }, 3);
      expect(why.lead).toBe('You used 3 in the last 90 days.');
    });

    it('explains what is missing while learning', () => {
      const why = paceWhy({ known: false, usesSoFar: 2, usesNeeded: 3 }, 3);
      expect(why).toEqual({
        title: 'Why the usage rate is not known yet',
        lead: '2 of 3 uses so far.',
        sum: null,
        rule: 'Every use counts. 3 uses set your rate. Until then, what you use goes back on your list.',
      });
    });

    it('falls back to the use count when the server sent no window', () => {
      expect(paceWhy({ known: true, usesSoFar: 5 }, 1).lead).toBe('5 uses so far.');
    });
  });
});
