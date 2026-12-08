import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useListView, useRememberedHostState } from '../inventory/listViewContext';
import { Disclosure } from '../inventory/Disclosure';
import { ProductLink } from '../inventory/ProductLink';
import { usePaneSequence } from '../inventory/paneContext';
import { Alert, Anchor, Button, Loader, Stack } from '@stockbot/ui/primitives';
import { getGroupHistory, getItemHistory } from '../../api/client';
import type { HistoryView } from '@stockbot/shared/types';
import {
  daysLeftLabel, deltaName, deltaText, formatMoveWhen, formatPaceNumber, learningLabel, moveTitle, onHandLabel, reasonLine,
} from './format';
import { useMoveCorrection } from './MoveCorrection';
import { StockBar } from './StockBar';
import '../groups/groups.css';
import { inlineFailure } from '@stockbot/shared/contract';
import './history.css';

/** The item history read returns at most this many moves, newest first. */
export const ITEM_HISTORY_LIMIT = 40;

type Filter = 'recent' | 'in' | 'out';

const filters: { id: Filter; label: string }[] = [
  { id: 'recent', label: 'Recent' },
  { id: 'in', label: 'Stocked in' },
  { id: 'out', label: 'Used' },
];

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2 || values.every((value) => value === 0)) return null;
  const max = Math.max(...values, 1);
  const width = 100;
  const height = 36;
  const step = width / (values.length - 1);
  const points = values.map((value, index) => {
    const x = index * step;
    const y = height - 2 - (value / max) * (height - 4);
    return `${x},${y}`;
  }).join(' ');
  return (
    <svg className="history-spark" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}

/** One plain line for the collapsed usage-pace summary in the item pane. */
function paceSummary(view: HistoryView): string {
  if (view.pace.known && view.pace.daysBetweenUses !== undefined) {
    return `About ${formatPaceNumber(view.pace.daysBetweenUses)} days between uses`;
  }
  return learningLabel(view.pace);
}

function PaceBlock({ view }: { view: HistoryView }) {
  const reason = reasonLine(view.reason);
  const showBar = (view.reason?.target ?? 0) > 0 && (view.reason?.kind === 'rate' || view.reason?.kind === 'fixed');
  return (
    <section className="history-pace" aria-live="polite">
      {view.pace.known && view.pace.daysBetweenUses !== undefined ? (
        <div>
          <p className="history-pace-figure">{formatPaceNumber(view.pace.daysBetweenUses)}</p>
          <p className="history-pace-label">days between uses</p>
        </div>
      ) : (
        <div>
          <p className="history-pace-unknown">{learningLabel(view.pace)}</p>
          <p className="history-pace-note">Three uses set the days between uses.</p>
        </div>
      )}
      {showBar
        ? <StockBar onHand={view.onHand} target={view.reason?.target ?? 0} />
        : <p className="history-support">{onHandLabel(view.onHand)}</p>}
      {view.pace.daysLeftKnown && view.onHand > 0 && (
        <p className="history-support">{daysLeftLabel(view.pace.daysLeft ?? 0)}</p>
      )}
      {reason !== '' && <p className="history-pace-reason">{reason}</p>}
      <Sparkline values={view.pace.sparkline ?? []} />
    </section>
  );
}

export function HistoryPage({ inlineItemId, onChanged, revision = 0 }: {
  inlineItemId?: string;
  onChanged?: () => void;
  /** Bump to reload, such as after Stock in or Stock out in the pane. */
  revision?: number;
} = {}) {
  const listView = useListView();
  const { itemId, groupId } = useParams();
  const subjectId = inlineItemId ?? itemId ?? groupId ?? '';
  const grouped = inlineItemId === undefined && groupId !== undefined;
  const [view, setView] = useState<HistoryView | null>(null);
  const [filter, setFilter] = useRememberedHostState<Filter>(`group-history:${subjectId}:filter`, 'recent', grouped);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [visibleCount, setVisibleCount] = useState(5);

  const load = useCallback(async () => {
    setError('');
    try {
      const next = grouped ? await getGroupHistory(subjectId) : await getItemHistory(subjectId);
      setView(next);
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to load history.') ?? '');
    } finally {
      setLoading(false);
    }
  }, [grouped, subjectId]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load, revision]);

  useEffect(() => {
    if (inlineItemId !== undefined) return undefined;
    const refresh = () => { void load(); };
    window.addEventListener('stockbot:item-changed', refresh);
    return () => window.removeEventListener('stockbot:item-changed', refresh);
  }, [inlineItemId, load]);

  const orderedMoves = view?.moves ?? [];
  const shown = orderedMoves.filter((move) => filter === 'recent' || move.direction === filter);
  usePaneSequence(shown.map((move) => ({ itemId: move.itemId, name: move.productName })),
    orderedMoves.flatMap((move) => move.itemId ? [move.itemId] : []), !loading && view !== null, grouped);
  const now = new Date();
  const inline = inlineItemId !== undefined;
  const correction = useMoveCorrection({
    moves: orderedMoves,
    paneOverlay: inline,
    onCorrected: async () => {
      await load();
      onChanged?.();
    },
  });
  const visible = inline ? shown.slice(0, visibleCount) : shown;
  const atLimit = inline && orderedMoves.length >= ITEM_HISTORY_LIMIT && visible.length === shown.length;

  return (
    <Stack webHook="bin-page history-page" gap="md">
      {inlineItemId === undefined && <Anchor webHook="history-back" to={grouped ? `/groups/${subjectId}` : listView.rememberedUrl('/inventory')}>
        {grouped ? 'Group' : 'Inventory'}
      </Anchor>}
      {loading && <Loader aria-label="Loading history" />}
      {error !== '' && <Alert color="red">{error}</Alert>}
      {view && (
        <>
          {inlineItemId === undefined && <div className="history-heading">
            <h1 className="history-name">{view.name}</h1>
            {view.detail && <p className="history-detail">{view.detail}</p>}
          </div>}
          {!inline && <PaceBlock view={view} />}
          <div className="history-filters" role="group" aria-label="Which moves to show">
            {filters.map((item) => (
              <button
                key={item.id}
                type="button"
                className="history-filter"
                aria-pressed={filter === item.id}
                onClick={() => { setFilter(item.id); setVisibleCount(5); }}
              >
                {item.label}
              </button>
            ))}
          </div>
          {view.moves.length === 0 && (
            <p className="history-empty">No stock moves yet. Stock this in or use some, and the pace shows up here.</p>
          )}
          {view.moves.length > 0 && shown.length === 0 && (
            <p className="history-empty">
              {filter === 'in' ? 'No stocked-in moves in this list.' : 'No uses in this list.'}
            </p>
          )}
          {shown.length > 0 && (
            <ol className="history-trail">
              {visible.map((move) => {
                const when = formatMoveWhen(new Date(move.at), now, move.source);
                const title = moveTitle(move.direction, move.quantity);
                return (
                  <li key={move.id} className="history-move">
                    <div className="history-move-copy">
                      <p className="history-move-title">{title}</p>
                      <p className="history-move-when">{when}</p>
                      {view.kind === 'group' && <p className="history-move-product"><ProductLink itemId={move.itemId}>{move.productName}</ProductLink></p>}
                    </div>
                    <span
                      className={move.direction === 'in' ? 'history-delta history-delta-in' : 'history-delta history-delta-out'}
                      aria-label={deltaName(move.direction, move.quantity)}
                    >
                      {deltaText(move.direction, move.quantity)}
                    </span>
                    {correction.menu(move, `Actions for ${title}, ${when}`)}
                  </li>
                );
              })}
            </ol>
          )}
          {inline && shown.length > visibleCount && (
            <Button variant="default" onPress={() => setVisibleCount((count) => count + 5)}>Show more</Button>
          )}
          {atLimit && (
            <p className="history-empty">
              {`Showing the latest ${ITEM_HISTORY_LIMIT} movements. Older ones are on the `}
              <Anchor to="/history">History page</Anchor>.
            </p>
          )}
          {inline && (
            <Disclosure title="Usage pace" summary={paceSummary(view)} className="history-pace-disclosure">
              <PaceBlock view={view} />
            </Disclosure>
          )}
        </>
      )}
      {correction.dialogs}
    </Stack>
  );
}
