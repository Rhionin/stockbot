import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { nth } from '@stockbot/shared/indexed';
import { eventsOnDay, levelAt, stops, type StockSeries } from './stockSeries';
import './history.css';

const WIDTH = 340;
const HEIGHT = 132;
const LEFT = 30;
const RIGHT = 8;
const TOP = 26;
const BOTTOM = 98;
const DAY = 24 * 60 * 60 * 1000;
/** Close enough to an event, in chart units, for the readout to snap to it. */
const SNAP = 9;

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const shortFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function amount(count: number): string {
  const rounded = Math.round(count * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function readout(series: StockSeries, at: number): { title: string; detail: string } {
  const { level, projected } = levelAt(series, at);
  if (projected) {
    const left = amount(level);
    return { title: `About ${shortFormat.format(at)}`, detail: level < 0.05 ? 'out · projected' : `~${left} left · projected` };
  }
  const happened = eventsOnDay(series, at)
    .map((event) => `${event.direction === 'in' ? 'Stocked in' : 'Used'} ${event.quantity}`)
    .join(', ');
  return { title: dayFormat.format(at), detail: happened === '' ? `${amount(level)} on hand` : `${amount(level)} on hand · ${happened}` };
}

/**
 * The shelf level over the pace window as a staircase, against the target, with
 * a dashed forecast to the run-out day. A pointer, a finger or the arrow keys
 * read the count at any moment.
 */
export function StockChart({ series, targetLabel, unit = '' }: { series: StockSeries; targetLabel: string; unit?: string }) {
  const [cursor, setCursor] = useState<number | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const span = series.end - series.start;
  const plot = WIDTH - LEFT - RIGHT;
  const x = (at: number) => LEFT + ((at - series.start) / span) * plot;
  const y = (level: number) => BOTTOM - (level / series.yMax) * (BOTTOM - TOP);
  const ticks = useMemo(() => {
    const values: number[] = [];
    for (let value = 0; value <= series.yMax; value += series.yStep) values.push(value);
    return values;
  }, [series.yMax, series.yStep]);
  const weeks = useMemo(() => {
    const lines: number[] = [];
    for (let at = series.start + 7 * DAY; at < series.end; at += 7 * DAY) lines.push(at);
    return lines;
  }, [series.start, series.end]);

  const steps = [{ at: series.start, level: series.startLevel }, ...series.events.map((event) => ({ at: event.at, level: event.level }))];
  let line = `M${x(series.start).toFixed(1)} ${y(series.startLevel).toFixed(1)}`;
  for (const step of steps.slice(1)) {
    line += ` H${x(step.at).toFixed(1)} V${y(step.level).toFixed(1)}`;
  }
  line += ` H${x(series.now).toFixed(1)}`;
  const area = `${line} V${y(0).toFixed(1)} H${x(series.start).toFixed(1)} Z`;

  const place = (clientX: number) => {
    const box = svgRef.current?.getBoundingClientRect();
    const scale = box && box.width > 0 ? box.width / WIDTH : 1;
    const chartX = (clientX - (box?.left ?? 0)) / scale;
    const nearest = series.events.reduce<number | null>((best, event) => {
      const gap = Math.abs(x(event.at) - chartX);
      return gap <= SNAP && (best === null || gap < Math.abs(x(best) - chartX)) ? event.at : best;
    }, null);
    const at = nearest ?? series.start + ((Math.min(Math.max(chartX, LEFT), WIDTH - RIGHT) - LEFT) / plot) * span;
    setCursor(Math.min(Math.max(at, series.start), series.end));
  };
  const hold = (milliseconds: number) => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => setCursor(null), milliseconds);
  };
  const onPointer = (event: PointerEvent<SVGRectElement>) => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    place(event.clientX);
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = stops(series);
    const here = cursor ?? series.now;
    let next: number | undefined;
    if (event.key === 'ArrowRight') next = all.find((stop) => stop > here + 1000) ?? all[all.length - 1];
    else if (event.key === 'ArrowLeft') next = [...all].reverse().find((stop) => stop < here - 1000) ?? all[0];
    else if (event.key === 'Home') next = all[0];
    else if (event.key === 'End') next = all[all.length - 1];
    else if (event.key === 'Escape') {
      setCursor(null);
      return;
    } else return;
    event.preventDefault();
    if (next !== undefined) setCursor(next);
  };

  const reading = cursor === null ? null : readout(series, cursor);
  const cx = cursor === null ? 0 : x(cursor);
  const marker = cursor === null ? null : levelAt(series, cursor);
  const tipWidth = reading === null ? 0 : Math.max(reading.title.length, reading.detail.length * 0.92) * 6.4 + 20;
  const tipX = Math.min(Math.max(cx - tipWidth / 2, LEFT), WIDTH - RIGHT - tipWidth);
  const out = series.tail;
  const uses = series.events.filter((event) => event.count !== undefined && event.direction === 'out');
  const digits = series.numbered && uses.length > 0 && uses.every((event, index) => index === 0 || x(event.at) - x(nth(uses, index - 1).at) >= 15);

  return (
    <div
      className="stock-chart"
      role="group"
      aria-label="Stock on hand over time"
      tabIndex={0}
      onKeyDown={onKey}
      onFocus={() => setCursor((current) => current ?? series.now)}
      onBlur={() => setCursor(null)}
    >
      <svg ref={svgRef} viewBox={`0 -8 ${WIDTH} ${HEIGHT + 8}`} role="img"
        aria-label={`Stock on hand since ${shortFormat.format(series.start)}: ${amount(series.onHand)} now${series.target > 0 ? `, ${targetLabel}` : ''}.`}>
        {weeks.map((at) => (
          <line key={at} className="stock-chart-week" x1={x(at)} x2={x(at)} y1={TOP} y2={BOTTOM} data-future={at > series.now ? '' : undefined} />
        ))}
        <line className="stock-chart-axis" x1={LEFT} x2={LEFT} y1={TOP} y2={BOTTOM} />
        {ticks.map((value) => (
          <g key={value}>
            <line className="stock-chart-tick" x1={LEFT - 4} x2={LEFT} y1={y(value)} y2={y(value)} />
            <text x={LEFT - 7} y={y(value) + 4} textAnchor="end">{value}</text>
          </g>
        ))}
        {unit !== '' && <text x={LEFT - 7} y={TOP - 10} textAnchor="end">{unit}</text>}
        {series.target > 0 && (
          <g>
            <line className="stock-chart-target" x1={LEFT} x2={WIDTH - RIGHT} y1={y(series.target)} y2={y(series.target)} />
            <text className="stock-chart-target-label" x={WIDTH - RIGHT} y={y(series.target) - 5} textAnchor="end">{targetLabel}</text>
          </g>
        )}
        {series.windowFrom !== null && (
          <rect className="stock-chart-window" x={x(series.windowFrom)} y={TOP} width={Math.max(x(series.now) - x(series.windowFrom), 0)} height={BOTTOM - TOP} />
        )}
        <path className="stock-chart-area" d={area} />
        <path className="stock-chart-line" d={line} />
        {uses.map((event) => (
          <g key={event.id} className="stock-chart-use" data-count={event.count}>
            <circle cx={x(event.at)} cy={y(event.level)} r={digits ? 6.5 : 3} />
            {digits && <text x={x(event.at)} y={y(event.level) + 3.2} textAnchor="middle">{event.count}</text>}
          </g>
        ))}
        {out && (
          <g>
            <path className="stock-chart-tail" d={`M${x(series.now)} ${y(series.onHand)} L${x(out.at)} ${y(out.level)}`} />
            <text className="stock-chart-out" x={WIDTH - RIGHT} y={Math.max(y(out.level) - 16, TOP + 10)} textAnchor="end">
              {`out ~${shortFormat.format(out.outAt)}`}
            </text>
          </g>
        )}
        <line className="stock-chart-now" x1={x(series.now)} x2={x(series.now)} y1={TOP} y2={BOTTOM} />
        <text x={x(series.start)} y={BOTTOM + 16} textAnchor="start">{shortFormat.format(series.start)}</text>
        {series.months.map((month) => (
          <text key={month.at} x={x(month.at)} y={BOTTOM + 16} textAnchor="middle">{month.label}</text>
        ))}
        <text className="stock-chart-today" x={x(series.now) + 4} y={BOTTOM + 16}>today</text>
        {reading !== null && marker !== null && (
          <g className="stock-chart-scrub" pointerEvents="none">
            <line x1={cx} x2={cx} y1={TOP - 4} y2={BOTTOM} />
            <circle cx={cx} cy={y(marker.level)} r="5.5" data-projected={marker.projected ? '' : undefined} />
            <rect className="stock-chart-tip" x={tipX} y={-8} width={tipWidth} height={38} rx="8" />
            <text className="stock-chart-tip-title" x={tipX + 10} y={7}>{reading.title}</text>
            <text className="stock-chart-tip-detail" x={tipX + 10} y={22}>{reading.detail}</text>
          </g>
        )}
        <rect
          className="stock-chart-hit" x={LEFT} y={TOP - 8} width={plot} height={BOTTOM - TOP + 8}
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onPointerLeave={(event) => { if (event.pointerType === 'mouse') setCursor(null); }}
          onPointerUp={(event) => { if (event.pointerType !== 'mouse') hold(1600); }}
          onPointerCancel={() => setCursor(null)}
        />
      </svg>
      <p className="stock-chart-sr" aria-live="polite">{reading === null ? '' : `${reading.title}, ${reading.detail}`}</p>
    </div>
  );
}
