import type { HistoryView, PaceReason } from '@stockbot/shared/types';
import { daysLeftLabel, formatPaceNumber, onHandLabel, reasonLine } from './format';
import { StockBar } from './StockBar';
import './history.css';

function monthsLabel(months: number): string {
  return months === 1 ? '1 month' : `${months} months`;
}

function Term({ value, caption, strong = false }: { value: string; caption: string; strong?: boolean }) {
  return (
    <span className={strong ? 'stock-math-term is-target' : 'stock-math-term'}>
      <span className="stock-math-value">{value}</span>
      <span className="stock-math-caption">{caption}</span>
    </span>
  );
}

/**
 * How the target comes from the supply length and the pace, as the sum itself:
 * months ÷ days per use = uses, rounded up to the number to keep.
 */
function TargetMath({ reason, daysBetweenUses }: { reason: PaceReason; daysBetweenUses: number }) {
  const target = reason.target ?? 0;
  const months = reason.months ?? 3;
  const need = formatPaceNumber(reason.need ?? target);
  const pace = formatPaceNumber(daysBetweenUses);
  const roundedUp = need !== String(target);
  const spoken = roundedUp
    ? `${monthsLabel(months)} at 1 every ${pace} days is ${need}, rounded up to keep ${target}.`
    : `${monthsLabel(months)} at 1 every ${pace} days is ${target} to keep.`;
  return (
    <p className="stock-math">
      <span className="stock-math-sr">{spoken}</span>
      <span className="stock-math-sum" aria-hidden="true">
        <Term value={monthsLabel(months)} caption="supply" />
        <span className="stock-math-op">÷</span>
        <Term value={`${pace} days`} caption="per use" />
        <span className="stock-math-op">=</span>
        {roundedUp && <>
          <Term value={need} caption="uses" />
          <span className="stock-math-op">→</span>
        </>}
        <Term value={String(target)} caption="to keep" strong />
      </span>
    </p>
  );
}

/**
 * Where the shelf stands against the target, and why. With a target it is the
 * sum that makes the target, the bar, and how short it is; without one it is
 * the one line that says why it is or isn't restocked.
 */
export function StockStanding({ view, showOnHand }: { view: HistoryView; showOnHand: boolean }) {
  const { reason, pace, onHand } = view;
  const target = reason?.target ?? 0;
  const barred = reason !== undefined && target > 0 && (reason.kind === 'rate' || reason.kind === 'fixed');
  const daysLeft = pace.daysLeftKnown && onHand > 0 ? daysLeftLabel(pace.daysLeft ?? 0) : '';
  if (barred) {
    const short = Math.max(target - onHand, 0);
    return (
      <div className="stock-standing">
        {reason.kind === 'rate' && pace.known && pace.daysBetweenUses !== undefined && (
          <TargetMath reason={reason} daysBetweenUses={pace.daysBetweenUses} />
        )}
        <StockBar onHand={onHand} target={target} />
        {(short > 0 || daysLeft !== '') && (
          <p className="stock-standing-caption">
            {short > 0 && <span className="stock-short" data-stock={onHand === 0 ? 'out' : 'low'}>{`${short} short`}</span>}
            {short > 0 && daysLeft !== '' && ' · '}
            {daysLeft}
          </p>
        )}
      </div>
    );
  }
  const why = reasonLine(reason);
  return (
    <div className="stock-standing">
      {showOnHand && <p className="history-support">{onHandLabel(onHand)}</p>}
      {daysLeft !== '' && <p className="history-support">{daysLeft}</p>}
      {why !== '' && <p className="history-pace-reason">{why}</p>}
    </div>
  );
}
