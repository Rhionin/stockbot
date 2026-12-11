import type { HistoryView } from '@stockbot/shared/types';
import { moveCountState } from './format';

const DAY = 24 * 60 * 60 * 1000;

export interface SeriesEvent {
  /** The move's id: unique even when two moves land at the same instant. */
  id: string;
  at: number;
  direction: 'in' | 'out';
  quantity: number;
  /** The level on the shelf right after this event. */
  level: number;
  /** Which counted use this is (1, 2, 3…) when it figures in the usage rate. */
  count?: number;
}

export interface SeriesTail {
  /** Where the dashed forecast ends: the run-out day, or the edge of the chart. */
  at: number;
  level: number;
  /** When the shelf is forecast to be empty. */
  outAt: number;
}

export interface MonthTick {
  at: number;
  label: string;
}

/** What the stock chart draws: the shelf level over the pace window, and a forecast. */
export interface StockSeries {
  start: number;
  now: number;
  /** Right edge of the chart: the end of the forecast, or now. */
  end: number;
  /** The level at `start`, before the first event in view. */
  startLevel: number;
  events: SeriesEvent[];
  target: number;
  yMax: number;
  yStep: number;
  tail: SeriesTail | null;
  perDay: number;
  onHand: number;
  months: MonthTick[];
  /** Where the pace window opens, when the rate is known. */
  windowFrom: number | null;
  /** Every counted use was a single unit, so the count can be drawn as digits. */
  numbered: boolean;
}

function niceAxis(top: number): { max: number; step: number } {
  const wanted = top + 1;
  for (const step of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) {
    if (wanted / step <= 5) return { max: Math.ceil(wanted / step) * step, step };
  }
  return { max: Math.ceil(wanted / 1000) * 1000, step: 1000 };
}

function monthTicks(start: number, now: number, end: number): MonthTick[] {
  const ticks: MonthTick[] = [];
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  cursor.setDate(1);
  cursor.setMonth(cursor.getMonth() + 1);
  const label = new Intl.DateTimeFormat(undefined, { month: 'short' });
  while (cursor.getTime() < end) {
    const at = cursor.getTime();
    // Leave room for the start date label and the "today" label.
    if (at - start > Math.max(3 * DAY, (end - start) * 0.14) && Math.abs(at - now) > 4 * DAY) ticks.push({ at, label: label.format(cursor) });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return ticks;
}

/**
 * The shelf level over the pace window, rebuilt from the moves and today's
 * count, and where it is heading at the current pace. The level just before the
 * oldest move shown is today's count less what every move since added, so it
 * stays right when older moves were cut off.
 */
export function buildSeries(view: HistoryView, now: Date): StockSeries | null {
  const moves = [...view.moves].sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
  const [first] = moves;
  if (!first) return null;
  const nowMs = now.getTime();
  const oldest = Date.parse(first.at);
  const windowStart = view.pace.known && view.pace.windowStart ? Date.parse(view.pace.windowStart) : Number.NaN;
  const start = Number.isNaN(windowStart) ? oldest : Math.min(windowStart, oldest);
  if (nowMs <= start) return null;

  const signed = (move: { direction: string; quantity: number }) => (move.direction === 'in' ? move.quantity : -move.quantity);
  let level = Math.max(view.onHand - moves.reduce((sum, move) => sum + signed(move), 0), 0);
  let startLevel = level;
  const events: SeriesEvent[] = [];
  let counted = 0;
  for (const move of moves) {
    level = Math.max(level + signed(move), 0);
    const at = Date.parse(move.at);
    if (at < start) {
      startLevel = level;
      continue;
    }
    const event: SeriesEvent = { id: move.id, at, direction: move.direction, quantity: move.quantity, level };
    if (moveCountState(move, view.pace) === 'counted') {
      counted += 1;
      event.count = counted;
    }
    events.push(event);
  }

  const perDay = view.pace.known && view.pace.daysBetweenUses ? 1 / view.pace.daysBetweenUses : 0;
  const target = view.reason?.target ?? 0;
  let tail: SeriesTail | null = null;
  if (perDay > 0 && view.onHand > 0) {
    const horizon = Math.min(Math.max((nowMs - start) / 2, 14 * DAY), 90 * DAY);
    const outAt = nowMs + (view.onHand / perDay) * DAY;
    const at = Math.min(nowMs + horizon, outAt);
    tail = { at, level: Math.max(view.onHand - (perDay * (at - nowMs)) / DAY, 0), outAt };
  }

  const top = Math.max(startLevel, ...events.map((event) => event.level), view.onHand, target);
  const axis = niceAxis(top);
  const end = tail ? nowMs + Math.min(Math.max((nowMs - start) / 2, 14 * DAY), 90 * DAY) : nowMs;
  return {
    start, now: nowMs, end, startLevel, events, target, yMax: axis.max, yStep: axis.step, tail, perDay,
    onHand: view.onHand, months: monthTicks(start, nowMs, end),
    windowFrom: Number.isNaN(windowStart) ? null : windowStart,
    numbered: events.every((event) => event.count === undefined || event.quantity === 1),
  };
}

/** The level on the shelf at a moment, and whether it is a forecast. */
export function levelAt(series: StockSeries, at: number): { level: number; projected: boolean } {
  if (at > series.now) {
    if (series.perDay <= 0) return { level: series.onHand, projected: true };
    return { level: Math.max(series.onHand - (series.perDay * (at - series.now)) / DAY, 0), projected: true };
  }
  let level = series.startLevel;
  for (const event of series.events) {
    if (event.at > at) break;
    level = event.level;
  }
  return { level, projected: false };
}

/** The events on the same local day as a moment, for naming what happened. */
export function eventsOnDay(series: StockSeries, at: number): SeriesEvent[] {
  const day = new Date(at);
  return series.events.filter((event) => {
    const when = new Date(event.at);
    return when.getFullYear() === day.getFullYear() && when.getMonth() === day.getMonth() && when.getDate() === day.getDate();
  });
}

/** Keyboard stops: the start, every event, today, and the run-out day. */
export function stops(series: StockSeries): number[] {
  const times = [series.start, ...series.events.map((event) => event.at), series.now];
  if (series.tail) times.push(series.tail.at);
  return [...new Set(times)].sort((left, right) => left - right);
}
