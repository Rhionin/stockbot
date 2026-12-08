import type { HistoryView } from '@stockbot/shared/types';
import { formatPaceNumber, learningLabel, reasonLine } from './format';
import { StockBar } from './StockBar';
import './history.css';

function monthsLabel(months: number): string {
  return months === 1 ? '1 month' : `${months} months`;
}

function Term({ children, caption, className = '' }: { children: React.ReactNode; caption: string; className?: string }) {
  return (
    <span className={`stock-math-term ${className}`.trim()}>
      <span className="stock-math-value">{children}</span>
      <span className="stock-math-caption">{caption}</span>
    </span>
  );
}

/**
 * Where the shelf stands and why the target is what it is: the bar first, then
 * the sum behind the target, with the supply length to change it and the pace
 * to see how it was worked out. `source` names where the target comes from;
 * without it (still loading, or no target to edit) the supply length is plain.
 */
export function RestockStanding({
  view, source, onEdit, onPace, editId,
}: {
  view: HistoryView;
  source: string | null;
  onEdit: () => void;
  onPace: () => void;
  editId?: string;
}) {
  const { reason, pace, onHand } = view;
  const target = reason?.target ?? 0;
  const months = reason?.months ?? 3;
  const measured = target > 0 && (reason?.kind === 'rate' || reason?.kind === 'fixed');
  const learning = reason?.kind === 'replace';
  const short = measured ? Math.max(target - onHand, 0) : 0;
  const daysLeft = pace.daysLeftKnown && onHand > 0 ? `about ${pace.daysLeft ?? 0} ${pace.daysLeft === 1 ? 'day' : 'days'} left` : '';

  const edit = (content: string, what: string) => (source === null
    ? <span className="stock-math-edit is-plain">{content}</span>
    : (
      <button type="button" id={editId} className="stock-math-edit" aria-label={`Change ${what}: ${content}, from ${source}`} onClick={onEdit}>
        {content}<span aria-hidden="true"> ✎</span>
      </button>
    ));

  let formula: React.ReactNode = null;
  if (reason?.kind === 'fixed' && measured) {
    formula = (
      <p className="stock-math">
        <span className="stock-math-sum is-fixed">
          <span className="stock-math-lead">You keep</span>
          <Term caption={source ?? ''} className="is-target">{edit(String(target), 'how many you keep')}</Term>
        </span>
      </p>
    );
  } else if ((reason?.kind === 'rate' && pace.known && pace.daysBetweenUses !== undefined) || learning) {
    const known = !learning && pace.known && pace.daysBetweenUses !== undefined;
    const need = formatPaceNumber(reason.need ?? target);
    const roundedUp = known && need !== String(target);
    formula = (
      <p className="stock-math">
        <span className="stock-math-sum">
          <Term caption={source ?? 'supply'}>{edit(monthsLabel(months), 'supply length')}</Term>
          <span className="stock-math-op" aria-hidden="true">÷</span>
          <Term caption="between uses">
            <button type="button" className="stock-math-link" onClick={onPace}
              aria-label={known ? `${formatPaceNumber(pace.daysBetweenUses ?? 0)} days between uses, see how it was worked out` : 'Days between uses is not known yet, see what counts'}>
              {known ? `${formatPaceNumber(pace.daysBetweenUses ?? 0)} days` : '? days'}<span aria-hidden="true"> ›</span>
            </button>
          </Term>
          <span className="stock-math-op" aria-hidden="true">=</span>
          {roundedUp && <>
            <Term caption="uses">{need}</Term>
            <span className="stock-math-op" aria-hidden="true">→</span>
          </>}
          <Term caption="to keep" className="is-target">{known ? String(target) : '?'}</Term>
        </span>
      </p>
    );
  }

  const why = measured && !learning ? '' : reasonLine(reason);
  return (
    <div className="stock-standing">
      <StockBar onHand={onHand} target={measured ? target : 0} />
      {learning && <p className="stock-standing-caption">{`${learningLabel(pace)}. Until then, what you use goes back on your list.`}</p>}
      {!learning && (short > 0 || daysLeft !== '') && (
        <p className="stock-standing-caption">
          {short > 0 && <span className="stock-short">{`${short} short`}</span>}
          {short > 0 && daysLeft !== '' && ' · '}
          {daysLeft}
        </p>
      )}
      {formula}
      {!learning && why !== '' && <p className="history-pace-reason">{why}</p>}
      {formula === null && source !== null && (
        <button type="button" id={editId} className="stock-math-link stock-change" onClick={onEdit}>Change target</button>
      )}
    </div>
  );
}
