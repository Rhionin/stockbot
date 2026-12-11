import { useEffect, useId, useRef, useState } from 'react';
import type { HistoryView } from '@stockbot/shared/types';
import { formatPaceNumber, learningLabel, reasonLine } from './format';
import { PaceWhy } from './PaceWhy';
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
 * the sum behind the target, labelled in product terms: the target supply to
 * change, the usage rate to open the working behind it, and the target stock
 * they make. `source` names where the target comes from; without it (still
 * loading, or no target to edit) the target supply is plain.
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
  const [open, setOpen] = useState(false);
  const [caret, setCaret] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const whyId = useId();
  useEffect(() => {
    if (!open) return undefined;
    const box = wrap.current?.getBoundingClientRect();
    const chip = opener.current?.getBoundingClientRect();
    if (box && chip) setCaret(chip.left + chip.width / 2 - box.left);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrap.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      opener.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const target = reason?.target ?? 0;
  const months = reason?.months ?? 3;
  const measured = target > 0 && (reason?.kind === 'rate' || reason?.kind === 'fixed');
  const learning = reason?.kind === 'replace';
  const short = measured ? Math.max(target - onHand, 0) : 0;
  const daysLeft = pace.daysLeftKnown && onHand > 0 ? `about ${pace.daysLeft ?? 0} ${pace.daysLeft === 1 ? 'day' : 'days'} left` : '';

  const edit = (content: string, what: string) => (source === null
    ? <span className="stock-math-edit is-plain">{content}</span>
    : (
      <button type="button" id={editId} className="stock-math-edit" title={source} aria-label={`Change ${what}: ${content}, from ${source}`} onClick={onEdit}>
        {content}<span aria-hidden="true"> ✎</span>
      </button>
    ));

  let formula: React.ReactNode = null;
  if (reason?.kind === 'fixed' && measured) {
    formula = (
      <p className="stock-math">
        <span className="stock-math-sum is-fixed">
          <span className="stock-math-lead">You keep</span>
          <Term caption="Target stock" className="is-target">{edit(String(target), 'how many you keep')}</Term>
        </span>
      </p>
    );
  } else if ((reason?.kind === 'rate' && pace.known && pace.daysBetweenUses !== undefined) || learning) {
    const known = !learning && pace.known && pace.daysBetweenUses !== undefined;
    const need = formatPaceNumber(reason.need ?? target);
    const roundedUp = known && need !== String(target);
    const rate = known ? `${formatPaceNumber(pace.daysBetweenUses ?? 0)} days` : '? days';
    formula = (
      <div className="stock-math-wrap" ref={wrap}>
        <p className="stock-math">
          <span className="stock-math-sum">
            <Term caption="Target supply">{edit(monthsLabel(months), 'supply length')}</Term>
            <span className="stock-math-op" aria-hidden="true">÷</span>
            <Term caption="Usage rate">
              <button type="button" ref={opener} className="stock-math-link stock-math-rate" aria-expanded={open} aria-controls={open ? whyId : undefined}
                aria-label={known ? `${rate} between uses, how it was worked out` : '? days between uses, not known yet, why'}
                onClick={() => setOpen((value) => !value)}>
                {rate}
              </button>
            </Term>
            <span className="stock-math-op" aria-hidden="true">{roundedUp ? '≈' : '='}</span>
            <Term caption="Target stock" className="is-target">{known ? String(target) : '?'}</Term>
          </span>
        </p>
        {open && <PaceWhy view={view} id={whyId} caret={caret} onHistory={() => { setOpen(false); onPace(); }} />}
      </div>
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
