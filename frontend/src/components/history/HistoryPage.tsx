import { useCallback, useContext, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useListView, useRememberedHostState } from '../inventory/listViewContext';
import { ProductLink } from '../inventory/ProductLink';
import { PaneContext, usePaneSequence } from '../inventory/paneContext';
import {
  ActionIcon, Alert, Anchor, Button, Collapse, Group, Loader, Menu, MenuItem, Modal, NumberInput, Stack,
} from '@stockbot/ui/primitives';
import { getGroupHistory, getItemHistory, setMoveQuantity, undoMove } from '../../api/client';
import { pairStockInMoveId, pairUndoCopy, pairUndoHideLine, quantityLocked } from '@stockbot/shared/contract';
import type { HistoryMove, HistoryView } from '@stockbot/shared/types';
import {
  daysLeftLabel, deltaName, deltaText, formatMoveWhen, formatPaceNumber, moveTitle, onHandLabel, quantityPrompt, trendLabel, undoCopy,
} from './format';
import { usePairHideLine } from './pairUndoPreview';
import '../groups/groups.css';
import { inlineFailure } from '@stockbot/shared/contract';
import './history.css';

type Filter = 'recent' | 'in' | 'out';

const grow = { flex: 1 };

const filters: { id: Filter; label: string }[] = [
  { id: 'recent', label: 'Recent' },
  { id: 'in', label: 'Stocked in' },
  { id: 'out', label: 'Used' },
];

function KebabIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="3.1" r="1.35" fill="currentColor" />
      <circle cx="8" cy="8" r="1.35" fill="currentColor" />
      <circle cx="8" cy="12.9" r="1.35" fill="currentColor" />
    </svg>
  );
}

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

function PaceBlock({ view }: { view: HistoryView }) {
  const trend = trendLabel(view.pace.trend);
  return (
    <section className="history-pace" aria-live="polite">
      {view.pace.known && view.pace.daysBetweenUses !== undefined ? (
        <div>
          <p className="history-pace-figure">{formatPaceNumber(view.pace.daysBetweenUses)}</p>
          <p className="history-pace-label">days between uses</p>
        </div>
      ) : (
        <div>
          <p className="history-pace-unknown">Pace not known yet</p>
          <p className="history-pace-note">Two uses, at least a week apart, set the days between uses.</p>
        </div>
      )}
      <p className="history-pace-note">Shopping uses a separate pace that needs more history. Until it has enough, it may replace what you use.</p>
      <p className="history-support">{onHandLabel(view.onHand)}</p>
      {view.pace.daysLeftKnown && view.onHand > 0 && (
        <p className="history-support">{daysLeftLabel(view.pace.daysLeft ?? 0)}</p>
      )}
      {trend !== '' && <p className="history-pace-note">{trend}</p>}
      <Sparkline values={view.pace.sparkline ?? []} />
    </section>
  );
}

export function HistoryPage({ inlineItemId, onChanged }: { inlineItemId?: string; onChanged?: () => void } = {}) {
  const pane = useContext(PaneContext);
  const listView = useListView();
  const { itemId, groupId } = useParams();
  const subjectId = inlineItemId ?? itemId ?? groupId ?? '';
  const grouped = inlineItemId === undefined && groupId !== undefined;
  const [view, setView] = useState<HistoryView | null>(null);
  const [filter, setFilter] = useRememberedHostState<Filter>(`group-history:${subjectId}:filter`, 'recent', grouped);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<HistoryMove | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [undoing, setUndoing] = useState<HistoryMove | null>(null);
  const [pending, setPending] = useState(false);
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
  }, [load]);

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
  const inlinePane = inlineItemId !== undefined && pane !== null;
  const editingVisible = editing !== null && (!inlinePane || pane.state?.overlay === 'history-edit');
  const undoingVisible = undoing !== null && (!inlinePane || pane.state?.overlay === 'history-undo');
  const closeEditing = () => { setEditing(null); if (inlinePane && pane.state?.overlay === 'history-edit') pane.close(); };
  const closeUndoing = () => { setUndoing(null); if (inlinePane && pane.state?.overlay === 'history-undo') pane.close(); };

  const saveQuantity = async () => {
    if (!editing) return;
    const next = Number(quantity);
    if (!Number.isInteger(next) || next < 1) {
      setError('Quantity has to be at least 1. Undo the move to remove it.');
      return;
    }
    setPending(true);
    setError('');
    try {
      await setMoveQuantity(editing.id, next);
      closeEditing();
      await load();
      onChanged?.();
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to change that quantity.') ?? '');
    } finally {
      setPending(false);
    }
  };

  const confirmUndo = async () => {
    if (!undoing) return;
    setPending(true);
    setError('');
    try {
      await undoMove(undoing.id);
      closeUndoing();
      await load();
      onChanged?.();
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to undo that move.') ?? '');
    } finally {
      setPending(false);
    }
  };

  const pair = undoing !== null && quantityLocked(undoing, view?.moves ?? []);
  const stockInMoveId = pair && undoing !== null ? pairStockInMoveId(undoing, view?.moves ?? []) : '';
  const hideLine = usePairHideLine(stockInMoveId);
  const pairCopy = pair && undoing !== null
    ? pairUndoCopy(undoing.productName, hideLine ? true : undefined)
    : null;
  const undo = undoing !== null && !pair ? undoCopy(undoing.direction, undoing.quantity) : null;

  return (
    <Stack webHook="bin-page history-page" gap="md">
      {inlineItemId === undefined && <Anchor webHook="history-back" to={grouped ? `/groups/${subjectId}` : listView.rememberedUrl('/inventory')}>
        {grouped ? 'Group' : 'Inventory'}
      </Anchor>}
      {loading && <Loader aria-label="Loading history" />}
      {error !== '' && editing === null && undoing === null && <Alert color="red">{error}</Alert>}
      {view && (
        <>
          {inlineItemId === undefined && <div className="history-heading">
            <h1 className="history-name">{view.name}</h1>
            {view.detail && <p className="history-detail">{view.detail}</p>}
          </div>}
          <PaceBlock view={view} />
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
              {(inlineItemId === undefined ? shown : shown.slice(0, visibleCount)).map((move) => {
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
                    <Menu
                        position="bottom-end"
                        target={(props) => (
                          <ActionIcon {...props} variant="subtle" size={44} webHook="history-menu" aria-label={`Actions for ${title}, ${when}`}>
                            <KebabIcon />
                          </ActionIcon>
                        )}
                      >
                        {!quantityLocked(move, view.moves) && (
                          <MenuItem onPress={() => { setQuantity(String(move.quantity)); setError(''); setEditing(move); if (inlinePane) pane.openChild('history-edit'); }}>
                            Change quantity
                          </MenuItem>
                        )}
                        <MenuItem onPress={() => { setError(''); setUndoing(move); if (inlinePane) pane.openChild('history-undo'); }}>
                          {move.direction === 'in' ? 'Undo this stock in' : 'Undo this use'}
                        </MenuItem>
                                          </Menu>
                  </li>
                );
              })}
            </ol>
          )}
          {inlineItemId !== undefined && shown.length > visibleCount && (
            <Button variant="default" onPress={() => setVisibleCount((count) => count + 5)}>Show more</Button>
          )}
        </>
      )}
      <Modal
        opened={editingVisible}
        onClose={() => { if (!pending) closeEditing(); }}
        title="Change quantity"
      >
        {editing && (
          <Stack gap="sm">
            <NumberInput
              inputWebHook="history-quantity"
              min={1}
              max={999}
              allowDecimal={false}
              hideControls
              clampBehavior="none"
              label={quantityPrompt(editing.direction)}
              value={quantity}
              onChange={(value) => setQuantity(String(value))}
            />
            {error !== '' && <Alert color="red">{error}</Alert>}
            <Button loading={pending} onPress={() => void saveQuantity()}>Save quantity</Button>
          </Stack>
        )}
      </Modal>
      <Modal
        opened={undoingVisible}
        onClose={() => { if (!pending) closeUndoing(); }}
        title={pairCopy?.title ?? undo?.title ?? 'Undo this move?'}
      >
        {(pairCopy ?? undo) && (
          <Stack gap="sm">
            <p className="history-empty">{(pairCopy ?? undo)?.body}</p>
            <Collapse
              expanded={pairCopy !== null && pairCopy.hideLine !== ''}
            >
              {undoing !== null && pair && (
                <p className="history-empty">{pairUndoHideLine(undoing.productName)}</p>
              )}
            </Collapse>
            {error !== '' && <Alert color="red">{error}</Alert>}
            <Group gap="sm" wrap="nowrap">
              <Button variant="default" disabled={pending} style={grow} onPress={closeUndoing}>
                {pairCopy?.cancel ?? 'Keep it'}
              </Button>
              <Button color="red" loading={pending} style={grow} onPress={() => void confirmUndo()}>
                {(pairCopy ?? undo)?.confirm}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
