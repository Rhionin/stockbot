import type { PaceReason } from '@stockbot/shared/types';

export function formatPaceNumber(days: number): string {
  const rounded = Math.round(days * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function onHandLabel(count: number): string {
  if (count === 0) return 'None on hand';
  if (count === 1) return '1 on hand';
  return `${count} on hand`;
}

export function daysLeftLabel(days: number): string {
  if (days === 1) return 'about 1 day left';
  return `about ${days} days left`;
}

/** What the pace shows while it is still being learned. */
export function learningLabel(pace: { usesSoFar?: number; usesNeeded?: number }): string {
  const needed = pace.usesNeeded ?? 3;
  const so = Math.min(pace.usesSoFar ?? 0, needed);
  return `Learning your pace: ${so} of ${needed} uses`;
}

function units(count: number): string {
  return count === 1 ? '1' : String(count);
}

/**
 * One sentence on why this item or group is, or isn't, restocked, for when
 * there is no target bar to show it. The household does the buying, so it says
 * what goes on the list, never that the app is buying.
 */
export function reasonLine(reason: PaceReason | undefined): string {
  if (reason === undefined) return '';
  const months = reason.months === 1 ? '1 month' : `${reason.months ?? 3} months`;
  switch (reason.kind) {
    case 'rate':
      return reason.buy > 0
        ? `${units(reason.buy)} more covers ${months} at your pace.`
        : `Enough for ${months} at your pace.`;
    case 'replace':
      return (reason.owed ?? 0) > 0
        ? `Until your pace is known, what you use goes back on your list: ${units(reason.owed ?? 0)} so far.`
        : 'Until your pace is known, what you use goes back on your list.';
    case 'fixed':
      return `You keep ${units(reason.target ?? 0)} on hand.`;
    case 'goal':
      return reason.buy > 0 ? `${units(reason.buy)} more meets the group goal.` : 'The group goal is met.';
    case 'manual':
      return `You added ${units(reason.buy)} to the list yourself.`;
    case 'in_group':
      return 'Restocked with its group.';
    case 'dont_restock':
      return "Set to don't restock.";
    case 'opening':
      return 'Restocking starts once you finish setting up your inventory.';
    default:
      return '';
  }
}

export function moveTitle(direction: string, quantity: number): string {
  if (direction === 'in') return `Stocked in ${quantity}`;
  return `Used ${quantity}`;
}

export function sourceLabel(source: string): string {
  if (source === 'backfill') return 'Added when taking out';
  return source === 'scan' ? 'scan' : 'by hand';
}

function sameDay(left: Date, right: Date): boolean {
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
}

// formatMoveWhen names the calendar day when it is today or yesterday, and
// includes the weekday and date otherwise so "Wed" is not an earlier week.
export function formatMoveWhen(at: Date, now: Date, source: string): string {
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(at);
  const how = sourceLabel(source);
  if (sameDay(at, now)) return `Today, ${time}, ${how}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(at, yesterday)) return `Yesterday, ${time}, ${how}`;
  const date = new Intl.DateTimeFormat(undefined, {
    weekday: 'short', month: 'short', day: 'numeric',
  }).format(at);
  return `${date}, ${time}, ${how}`;
}

export function formatMoveClock(at: Date, source: string): string {
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(at);
  return `${time}, ${sourceLabel(source)}`;
}

export function dayHeading(at: Date, now: Date): string {
  if (sameDay(at, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(at, yesterday)) return 'Yesterday';
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  };
  if (at.getFullYear() !== now.getFullYear()) options.year = 'numeric';
  return new Intl.DateTimeFormat(undefined, options).format(at);
}

export interface DayGroup<T> {
  key: string;
  heading: string;
  moves: T[];
}

// ledgerDayKey matches a chart day to its section in the list.
export function ledgerDayKey(at: Date): string {
  return `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`;
}

// groupMovesByDay keeps the incoming order, which is newest first, and
// starts a new day only when the calendar day changes.
export function groupMovesByDay<T extends { at: string }>(moves: T[], now: Date): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const move of moves) {
    const at = new Date(move.at);
    const key = ledgerDayKey(at);
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.moves.push(move);
    } else {
      groups.push({ key, heading: dayHeading(at, now), moves: [move] });
    }
  }
  return groups;
}

export function directionWord(direction: string): string {
  return direction === 'in' ? 'Stocked in' : 'Used';
}

export function ledgerEmptyCopy(direction: 'all' | 'in' | 'out', query: string): string {
  const searching = query.trim() !== '';
  if (!searching && direction === 'all') {
    return 'No stock moves yet. Stock something in or use something, and it shows up here.';
  }
  if (searching && direction === 'all') return 'No moves match that search.';
  if (searching && direction === 'in') return 'No stocked-in moves match that search.';
  if (searching && direction === 'out') return 'No uses match that search.';
  if (direction === 'in') return 'No stocked-in moves in this list.';
  return 'No uses in this list.';
}

export function deltaText(direction: string, quantity: number): string {
  return direction === 'in' ? `+${quantity}` : `−${quantity}`;
}

export function deltaName(direction: string, quantity: number): string {
  if (direction === 'in') {
    return quantity === 1 ? '1 stocked in' : `${quantity} stocked in`;
  }
  return quantity === 1 ? '1 used' : `${quantity} used`;
}

export function undoCopy(
  direction: string,
  quantity: number,
): { title: string; body: string; confirm: string } {
  if (direction === 'in') {
    const shelf = quantity === 1 ? '1 unit leaves the shelf' : `${quantity} units leave the shelf`;
    return {
      title: 'Undo this stock in?',
      body: `${shelf}. The pace is recalculated from the remaining history.`,
      confirm: 'Undo stock in',
    };
  }
  const shelf = quantity === 1 ? '1 unit goes back on the shelf' : `${quantity} units go back on the shelf`;
  return {
    title: 'Undo this use?',
    body: `${shelf}. The pace is recalculated from the remaining history.`,
    confirm: 'Undo this use',
  };
}

export function quantityPrompt(direction: string): string {
  return direction === 'in'
    ? 'How many units should this stock in be?'
    : 'How many units were actually used?';
}

/** "Oct 7": a date without the year, for the pace window. */
export function shortDate(at: Date): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(at);
}

/**
 * How a move figures in the pace. Uses inside the pace window are `counted`.
 * Anything before counting began is `starting`: it never counts. Everything
 * else, such as a restock or a use older than the window, is `plain`.
 */
export function moveCountState(
  move: { direction: string; at: string },
  pace: { known: boolean; trackingSince?: string; windowStart?: string },
): 'counted' | 'starting' | 'plain' {
  const at = Date.parse(move.at);
  const since = pace.trackingSince === undefined ? Number.NaN : Date.parse(pace.trackingSince);
  if (!Number.isNaN(since) && at <= since) return 'starting';
  if (move.direction !== 'out' || Number.isNaN(since)) return 'plain';
  if (!pace.known) return 'counted';
  const from = pace.windowStart === undefined ? Number.NaN : Date.parse(pace.windowStart);
  return Number.isNaN(from) || at >= from ? 'counted' : 'plain';
}

function monthsWords(months: number): string {
  return months === 1 ? '1 month' : `${months} months`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What the usage rate popover says: how the days between uses were worked out,
 * or why they are not known yet. `sum` is the division behind the rate.
 */
export function paceWhy(
  pace: {
    known: boolean; daysBetweenUses?: number; trackingSince?: string; windowStart?: string; windowDays?: number;
    windowCount?: number; usesSoFar?: number; usesNeeded?: number;
  },
  months: number,
): { title: string; lead: string; sum: { work: string; result: string } | null; rule: string } {
  const rule = `Every use counts. Looks back up to ${monthsWords(months)}, so the rate settles as history grows.`;
  const rate = pace.daysBetweenUses === undefined ? '' : formatPaceNumber(pace.daysBetweenUses);
  if (pace.known && pace.windowStart !== undefined && pace.windowCount !== undefined && pace.windowDays !== undefined) {
    const count = formatPaceNumber(pace.windowCount);
    const days = formatPaceNumber(pace.windowDays);
    const since = Date.parse(pace.trackingSince ?? '');
    const began = !Number.isNaN(since) && Math.abs(Date.parse(pace.windowStart) - since) < DAY_MS;
    const span = began
      ? `the ${days} days since ${shortDate(new Date(pace.windowStart))}, when tracking began`
      : `the last ${days} days`;
    return {
      title: `How ${rate} days was worked out`,
      lead: `You used ${count} in ${span}.`,
      sum: { work: `${days} days ÷ ${count}`, result: `= ${rate} days` },
      rule,
    };
  }
  if (pace.known) {
    return { title: 'How the usage rate was worked out', lead: `${pace.usesSoFar ?? 0} uses so far.`, sum: null, rule };
  }
  const needed = pace.usesNeeded ?? 3;
  return {
    title: 'Why the usage rate is not known yet',
    lead: `${Math.min(pace.usesSoFar ?? 0, needed)} of ${needed} uses so far.`,
    sum: null,
    rule: `Every use counts. ${needed} uses set your rate. Until then, what you use goes back on your list.`,
  };
}
