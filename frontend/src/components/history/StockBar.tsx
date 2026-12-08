import { stockState } from '../../stockState';
import './history.css';

/**
 * How full the shelf is against what the household wants on hand: the fill is
 * on hand over the target, and a full bar means the target is met. It shows
 * amber while there is still something to buy and red when the shelf is empty.
 */
export function StockBar({ onHand, target }: { onHand: number; target: number }) {
  if (!(target > 0)) return null;
  const fraction = Math.min(Math.max(onHand / target, 0), 1);
  const state = stockState(onHand, onHand < target);
  const label = `${onHand} of ${target} on hand`;
  return (
    <div
      className="stock-bar"
      data-stock={state}
      role="meter"
      aria-label="Stock on hand"
      aria-valuemin={0}
      aria-valuemax={target}
      aria-valuenow={Math.min(onHand, target)}
      aria-valuetext={label}
    >
      <div className="stock-bar-fill" style={{ width: `${fraction * 100}%` }} aria-hidden="true" />
      <p className="stock-bar-label">{label}</p>
    </div>
  );
}
