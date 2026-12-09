import type { HistoryView } from '@stockbot/shared/types';
import { paceExplanation } from './format';
import { StockChart } from './StockChart';
import { buildSeries } from './stockSeries';
import './history.css';

function targetWords(view: HistoryView): string {
  const target = view.reason?.target ?? 0;
  if (target <= 0) return '';
  return view.reason?.kind === 'fixed' ? `you keep ${target}` : `target ${target}`;
}

/** How the pace was worked out, over the stock chart it comes from. */
export function PaceExplainer({ view, now, unit }: { view: HistoryView; now: Date; unit?: string }) {
  const text = paceExplanation(view.pace, view.reason?.months ?? 3);
  const series = buildSeries(view, now);
  return (
    <div className="pace-explainer">
      <div className="pace-explainer-row">
        <span className="pace-explainer-left">{text.left}</span>
        <strong className="pace-explainer-right">{text.right}</strong>
      </div>
      <p className="pace-explainer-rule">{text.rule}</p>
      {series !== null && <StockChart series={series} targetLabel={targetWords(view)} unit={unit} />}
    </div>
  );
}
