import type { HistoryView } from '@stockbot/shared/types';
import { StockChart } from './StockChart';
import { buildSeries } from './stockSeries';
import './history.css';

function targetWords(view: HistoryView): string {
  const target = view.reason?.target ?? 0;
  if (target <= 0) return '';
  return view.reason?.kind === 'fixed' ? `you keep ${target}` : `target ${target}`;
}

/** The stock chart an item's history opens with, when there is enough to draw. */
export function StockHistoryChart({ view, now, unit }: { view: HistoryView; now: Date; unit?: string }) {
  const series = buildSeries(view, now);
  if (series === null) return null;
  return <StockChart series={series} targetLabel={targetWords(view)} unit={unit} />;
}
