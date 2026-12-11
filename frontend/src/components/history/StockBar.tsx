import { stockState } from '../../stockState';
import './history.css';

/**
 * How full the shelf is against what the household wants on hand: the fill is
 * on hand over the target, and a full bar means the target is met. It shows
 * amber while the shelf is under target and red when it is empty. With no
 * target to measure against it shows the count alone, full unless the shelf is
 * empty.
 */
export function StockBar({ onHand, target = 0 }: { onHand: number; target?: number }) {
  const measured = target > 0;
  const fraction = measured ? Math.min(Math.max(onHand / target, 0), 1) : onHand > 0 ? 1 : 0;
  const state = stockState(onHand, measured && onHand < target);
  const label = measured ? `${onHand} of ${target} on hand` : onHand === 0 ? 'None on hand' : `${onHand} on hand`;
  return (
    <div
      className="stock-bar"
      data-stock={state}
      role="meter"
      aria-label="Stock on hand"
      aria-valuemin={0}
      aria-valuemax={measured ? target : Math.max(onHand, 1)}
      aria-valuenow={measured ? Math.min(onHand, target) : onHand}
      aria-valuetext={label}
    >
      <div className="stock-bar-fill" style={{ width: `${fraction * 100}%` }} aria-hidden="true" />
      <p className="stock-bar-label">{label}</p>
    </div>
  );
}
