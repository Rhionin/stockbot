import type { HistoryView } from '@stockbot/shared/types';
import { formatPaceNumber, paceWhy } from './format';
import './history.css';

function monthsLabel(months: number): string {
  return months === 1 ? '1 month' : `${months} months`;
}

/** The popover behind the usage rate: the sum that produced it, in plain words. */
export function PaceWhy({
  view, id, caret, onHistory,
}: {
  view: HistoryView;
  id: string;
  /** Distance from the left edge to the rate it points at, in pixels. */
  caret: number;
  onHistory: () => void;
}) {
  const months = view.reason?.months ?? 3;
  const why = paceWhy(view.pace, months);
  const target = view.reason?.target ?? 0;
  const need = view.reason?.need;
  const exact = need === undefined ? null : formatPaceNumber(need);
  const rounded = why.sum !== null && exact !== null && target > 0 && exact !== String(target) ? exact : null;
  return (
    <div id={id} className="pace-why" role="region" aria-label={why.title} style={{ '--pace-why-caret': `${caret}px` } as React.CSSProperties}>
      <h4 className="pace-why-title">{why.title}</h4>
      <p className="pace-why-lead">{why.lead}</p>
      {why.sum !== null && (
        <p className="pace-why-sum">
          <span>{why.sum.work}</span>
          <strong>{why.sum.result}</strong>
        </p>
      )}
      {rounded !== null && (
        <p className="pace-why-rule">{`Over ${monthsLabel(months)} that is ${rounded} uses, so the target is ${target}.`}</p>
      )}
      <p className="pace-why-rule">{why.rule}</p>
      <button type="button" className="pace-why-go" onClick={onHistory}>See these uses in History ›</button>
    </div>
  );
}
