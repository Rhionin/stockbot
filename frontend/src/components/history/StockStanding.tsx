import type { HistoryView } from '@stockbot/shared/types';
import { daysLeftLabel, onHandLabel, reasonLine } from './format';
import './history.css';

/** Where a group stands outside the item pane: its count, days left and why. */
export function StockStanding({ view }: { view: HistoryView }) {
  const { reason, pace, onHand } = view;
  const daysLeft = pace.daysLeftKnown && onHand > 0 ? daysLeftLabel(pace.daysLeft ?? 0) : '';
  const why = reasonLine(reason);
  return (
    <div className="stock-standing">
      <p className="history-support">{onHandLabel(onHand)}</p>
      {daysLeft !== '' && <p className="history-support">{daysLeft}</p>}
      {why !== '' && <p className="history-pace-reason">{why}</p>}
    </div>
  );
}
