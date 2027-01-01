import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useListView, useRememberedHostState } from '../inventory/listViewContext';
import { ProductLink } from '../inventory/ProductLink';
import { usePaneSequence } from '../inventory/paneContext';
import { Alert, Anchor, Button, Loader, Stack, Text } from '@stockbot/ui/primitives';
import { getGroupHistory, getItemHistory } from '../../api/client';
import { lastKnownStamp, readLastKnown, writeLastKnown } from '../../api/lastKnown';
import { startHistoryTiming, type HistoryTiming } from '../../telemetry/historyTiming';
import { ServerNoticeBanner } from '../shell/ServerNoticeBanner';
import type { HistoryView } from '@stockbot/shared/types';
import {
  deltaName, deltaText, formatMoveWhen, formatPaceNumber, learningLabel, moveCountState, moveTitle,
} from './format';
import { useMoveCorrection } from './MoveCorrection';
import { StockHistoryChart } from './StockHistoryChart';
import { StockStanding } from './StockStanding';
import '../groups/groups.css';
import { inlineFailure } from '@stockbot/shared/contract';
import './history.css';

/** The item history read returns this many moves per page, newest first. */
export const ITEM_HISTORY_LIMIT = 40;

const UPDATING_TEXT = 'Updating…';

const isSavedHistory = (data: unknown): data is HistoryView => {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  return Array.isArray(record['moves']) && typeof record['pace'] === 'object' && record['pace'] !== null
    && typeof record['name'] === 'string';
};

const formatKnownAt = (timestamp: number): string =>
  new Date(timestamp).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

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

/** How fast a group is used, and where it stands. Items show this in their pane. */
function PaceBlock({ view }: { view: HistoryView }) {
  return (
    <section className="history-pace" aria-live="polite">
      {view.pace.known ? (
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
      <Sparkline values={view.pace.sparkline} />
      <StockStanding view={view} />
    </section>
  );
}

export function HistoryPage({ inlineItemId, unit, onChanged, onView, onFailed, revision = 0 }: {
  inlineItemId?: string;
  /** The item's unit, named on the stock chart's axis. */
  unit?: string;
  /** Hears a failed read, so the pane can still offer the target without the history. */
  onFailed?: () => void;
  /** Hears each read, so the item pane can show the stock standing with the target. */
  onView?: (view: HistoryView) => void;
  onChanged?: () => void;
  /** Bump to reload, such as after Stock in or Stock out in the pane. */
  revision?: number;
} = {}) {
  const listView = useListView();
  const { itemId, groupId } = useParams();
  const subjectId = inlineItemId ?? itemId ?? groupId ?? '';
  const grouped = inlineItemId === undefined && groupId !== undefined;
  const savedName = `history:${grouped ? 'group' : 'item'}:${subjectId}`;
  // Re-read only when the subject changes, so a copy saved by a later load
  // does not swap in under rows the user is already looking at.
  const saved = useMemo(() => readLastKnown(savedName, isSavedHistory), [savedName]);
  const [fresh, setFresh] = useState<{ name: string; view: HistoryView; at: number } | null>(null);
  const freshHere = fresh?.name === savedName ? fresh : null;
  const showingSaved = freshHere === null && saved !== null;
  const view = freshHere?.view ?? saved?.data ?? null;
  const timing = useRef<HistoryTiming | null>(null);
  const timedName = useRef('');
  const [filter, setFilter] = useRememberedHostState<Filter>(`group-history:${subjectId}:filter`, 'recent', grouped);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [offlineLoad, setOfflineLoad] = useState(false);
  const [older, setOlder] = useState<{ name: string; moves: HistoryView['moves']; next: string | undefined } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState('');
  const olderHere = older?.name === savedName ? older : null;
  // Reloads overlap (corrections, pane stock actions, item-changed events):
  // only the newest load, while mounted, may land. `appliedLoads` counts the
  // loads that replaced the view, so a Show more page from before one is dropped.
  const loadGeneration = useRef(0);
  const appliedLoads = useRef(0);

  useEffect(() => () => {
    loadGeneration.current += 1;
  }, []);

  const load = useCallback(async () => {
    const request = ++loadGeneration.current;
    const stale = () => request !== loadGeneration.current;
    setError('');
    setOfflineLoad(false);
    const stamp = lastKnownStamp();
    if (timedName.current !== savedName) {
      timedName.current = savedName;
      timing.current = startHistoryTiming(readLastKnown(savedName, isSavedHistory) === null ? 'network' : 'cached');
    }
    try {
      const next = grouped ? await getGroupHistory(subjectId) : await getItemHistory(subjectId);
      if (stale()) return;
      writeLastKnown(savedName, { ...next, moves: next.moves.slice(0, ITEM_HISTORY_LIMIT) }, stamp);
      appliedLoads.current += 1;
      setFresh({ name: savedName, view: next, at: Date.now() });
      setOlder(null);
    } catch (requestError) {
      if (stale()) return;
      const message = inlineFailure(requestError, 'Unable to load history.');
      setOfflineLoad(message === null);
      setError(message ?? '');
      timing.current?.failed();
      onFailed?.();
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [grouped, subjectId, savedName, onFailed]);

  useEffect(() => {
    if (view) onView?.(view);
  }, [view, onView]);

  const painted = view !== null;
  useEffect(() => {
    if (!painted) return undefined;
    const frame = requestAnimationFrame(() => timing.current?.painted());
    return () => cancelAnimationFrame(frame);
  }, [painted]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load, revision]);

  useEffect(() => {
    if (inlineItemId !== undefined) return undefined;
    const refresh = () => { void load(); };
    window.addEventListener('stockbot:item-changed', refresh);
    return () => window.removeEventListener('stockbot:item-changed', refresh);
  }, [inlineItemId, load]);

  const nextBefore = olderHere ? olderHere.next : view?.nextBefore;
  const orderedMoves = olderHere ? [...(view?.moves ?? []), ...olderHere.moves] : (view?.moves ?? []);
  const showOlder = async () => {
    if (nextBefore === undefined) return;
    const viewLoad = appliedLoads.current;
    setLoadingOlder(true);
    setOlderError('');
    try {
      const page = await getItemHistory(subjectId, { before: nextBefore });
      if (viewLoad !== appliedLoads.current) return;
      setOlder({ name: savedName, moves: [...(olderHere?.moves ?? []), ...page.moves], next: page.nextBefore });
    } catch (requestError) {
      if (viewLoad !== appliedLoads.current) return;
      setOlderError(inlineFailure(requestError, 'Unable to load history.') ?? 'Unable to load history.');
    } finally {
      setLoadingOlder(false);
    }
  };
  const shown = orderedMoves.filter((move) => inlineItemId !== undefined || filter === 'recent' || move.direction === filter);
  usePaneSequence(shown.map((move) => ({ itemId: move.itemId, name: move.productName })),
    orderedMoves.flatMap((move) => move.itemId ? [move.itemId] : []), !loading && view !== null, grouped);
  const now = new Date();
  const inline = inlineItemId !== undefined;
  const correction = useMoveCorrection({
    moves: orderedMoves,
    paneOverlay: inline,
    disabled: showingSaved,
    onCorrected: async () => {
      await load();
      onChanged?.();
    },
  });
  const hasOlder = !grouped && !showingSaved && nextBefore !== undefined;

  return (
    <Stack webHook="bin-page history-page" gap="md">
      {loading && !showingSaved && <Loader aria-label="Loading history" />}
      {showingSaved && !offlineLoad && error === '' && <ServerNoticeBanner text={UPDATING_TEXT} inset />}
      {showingSaved && (offlineLoad || error !== '') && (
        <Text c="dimmed">{`Couldn't refresh. Showing what we knew at ${formatKnownAt(saved.savedAt)}.`}</Text>
      )}
      {error !== '' && (
        <>
          <Alert color="red">{error}</Alert>
          <Button variant="default" onPress={() => { void load(); }}>Try again</Button>
        </>
      )}
      {view && (
        <>
          {inlineItemId === undefined && <div className="history-heading">
            <h1 className="history-name">{view.name}</h1>
            {view.detail && <p className="history-detail">{view.detail}</p>}
          </div>}
          {!inline && <PaceBlock view={view} />}
          {inline && <StockHistoryChart view={view} now={now} unit={unit} />}
          {!inline && <div className="history-filters" role="group" aria-label="Which moves to show">
            {filters.map((item) => (
              <button
                key={item.id}
                type="button"
                className="history-filter"
                aria-pressed={filter === item.id}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>}
          {view.moves.length === 0 && (
            <>
              <p className="history-empty">No stock moves yet. Stock this in or use some, and the pace shows up here.</p>
              {!inline && (
                <Anchor webHook="history-empty-action" to={grouped ? `/groups/${subjectId}` : listView.rememberedUrl('/inventory')}>
                  {grouped ? 'Go to the group' : 'Go to Inventory'}
                </Anchor>
              )}
            </>
          )}
          {view.moves.length > 0 && shown.length === 0 && (
            <>
              <p className="history-empty">
                {filter === 'in' ? 'No stocked-in moves in this list.' : 'No uses in this list.'}
              </p>
              {!inline && <Button variant="default" onPress={() => setFilter('recent')}>Show all moves</Button>}
            </>
          )}
          {shown.length > 0 && (
            <ol className="history-trail">
              {shown.map((move) => {
                const state = moveCountState(move, view.pace);
                const starting = state === 'starting';
                const when = `${formatMoveWhen(new Date(move.at), now, move.source)}${starting ? ' · not counted' : ''}`;
                const title = moveTitle(move.direction, move.quantity);
                const heading = starting && move.direction === 'in' ? `${title} · starting stock` : title;
                return (
                  <li key={move.id} className={starting ? 'history-move is-starting' : 'history-move'}>
                    <div className="history-move-copy">
                      <p className="history-move-title">
                        {heading}
                        {state === 'counted' && <span className="history-counted">counted</span>}
                      </p>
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
          {hasOlder && (
            <Button variant="default" loading={loadingOlder} onPress={() => { void showOlder(); }}>
              Show more
            </Button>
          )}
          {olderError !== '' && <Alert color="red">{olderError}</Alert>}
        </>
      )}
      {correction.dialogs}
    </Stack>
  );
}
