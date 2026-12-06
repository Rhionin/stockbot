import { useCallback, useContext, useEffect, useState } from 'react';
import {
  ActionIcon, Alert, Button, Collapse, Group, Loader, Menu, MenuItem, Modal, NumberInput, Stack, TextInput, Title,
} from '@stockbot/ui/primitives';
import { getHouseholdHistory, setMoveQuantity, undoMove } from '../../api/client';
import { inlineFailure, pairStockInMoveId, pairUndoCopy, pairUndoHideLine, quantityLocked } from '@stockbot/shared/contract';
import type { LedgerMove } from '@stockbot/shared/types';
import { ProductPhoto } from '../inventory/ProductPhoto';
import { ProductLink } from '../inventory/ProductLink';
import { PaneContext, usePaneSequence } from '../inventory/paneContext';
import { useRememberedHostState } from '../inventory/listViewContext';
import {
  deltaName, deltaText, directionWord, formatMoveClock, groupMovesByDay, ledgerEmptyCopy, quantityPrompt, undoCopy,
} from './format';
import { PulseChart, type PulseInspect } from './PulseChart';
import '../groups/groups.css';
import '../inventory/shelf.css';
import { usePairHideLine } from './pairUndoPreview';
import './history.css';

type Direction = 'all' | 'in' | 'out';

// The Used response is only stock-outs, so the backfill stock-in that locks
// the matching use is loaded with the same search and no direction.
async function readLedger(direction: Direction, query: string) {
  const trimmed = query.trim();
  const q = trimmed === '' ? undefined : trimmed;
  const next = await getHouseholdHistory({
    direction: direction === 'all' ? undefined : direction,
    q,
  });
  if (direction !== 'out') return { moves: next.moves, lockMoves: next.moves, setupAt: next.setupAt };
  const wider = await getHouseholdHistory({ q });
  return { moves: next.moves, lockMoves: wider.moves, setupAt: next.setupAt };
}

const grow = { flex: 1 };

const filters: { id: Direction; label: string }[] = [
  { id: 'all', label: 'All' },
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

export function LedgerPage() {
  const paneHost = useContext(PaneContext);
  const paneEnabled = paneHost !== null;
  const [moves, setMoves] = useState<LedgerMove[] | null>(null);
  const [lockMoves, setLockMoves] = useState<LedgerMove[]>([]);
  const [setupAt, setSetupAt] = useState<string | undefined>();
  const [inspectedKey, setInspectedKey] = useState<string | null>(null);
  const [direction, setDirection] = useRememberedHostState<Direction>('ledger:direction', 'all');
  const [query, setQuery] = useRememberedHostState<string>('ledger:query', '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<LedgerMove | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [undoing, setUndoing] = useState<LedgerMove | null>(null);
  const [pending, setPending] = useState(false);
  const [paneRevision, setPaneRevision] = useState(0);
  const [availableItems, setAvailableItems] = useState<string[] | null>(null);

  useEffect(() => {
    if (!paneEnabled) return undefined;
    let active = true;
    void getHouseholdHistory().then((ledger) => {
      if (active) setAvailableItems(ledger.moves.map((move) => move.itemId));
    }).catch(() => { if (active) setAvailableItems([]); });
    return () => { active = false; };
  }, [paneEnabled, paneRevision]);

  useEffect(() => {
    const refresh = () => setPaneRevision((revision) => revision + 1);
    window.addEventListener('stockbot:item-changed', refresh);
    return () => window.removeEventListener('stockbot:item-changed', refresh);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      try {
        const next = await readLedger(direction, query);
        if (!active) return;
        setMoves(next.moves);
        setLockMoves(next.lockMoves);
        setSetupAt(next.setupAt);
        setError('');
      } catch (requestError) {
        if (!active) return;
        setError(inlineFailure(requestError, 'Unable to load history.') ?? '');
      } finally {
        if (active) setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [direction, query, paneRevision]);

  const reload = async () => {
    const next = await readLedger(direction, query);
    setMoves(next.moves);
    setLockMoves(next.lockMoves);
    setSetupAt(next.setupAt);
  };

  const onInspect = useCallback((day: PulseInspect | null) => {
    setInspectedKey(day?.key ?? null);
  }, []);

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
      setEditing(null);
      await reload();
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
      setUndoing(null);
      await reload();
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to undo that move.') ?? '');
    } finally {
      setPending(false);
    }
  };

  const now = new Date();
  const groups = groupMovesByDay(moves ?? [], now);
  usePaneSequence(groups.flatMap((day) => day.moves.map((move) => ({ itemId: move.itemId, name: move.productName }))),
    availableItems ?? (moves ?? []).map((move) => move.itemId), !loading && moves !== null && (!paneEnabled || availableItems !== null));
  const pair = undoing !== null && quantityLocked(undoing, lockMoves);
  const stockInMoveId = pair && undoing !== null ? pairStockInMoveId(undoing, lockMoves) : '';
  const hideLine = usePairHideLine(stockInMoveId);
  const pairCopy = pair && undoing !== null
    ? pairUndoCopy(undoing.productName, hideLine ? true : undefined)
    : null;
  const undo = undoing !== null && !pair ? undoCopy(undoing.direction, undoing.quantity) : null;
  const showEmpty = !loading && error === '' && moves !== null && groups.length === 0;

  return (
    <Stack webHook="bin-page ledger-page" gap={0}>
      <Title order={1} size="h3" webHook="ledger-title">History</Title>
      <div className="ledger-tools">
        <TextInput
          webHook="ledger-search"
          label="Search products or groups"
          value={query}
          onChangeText={setQuery}
          autoComplete="off"
        />
        <div className="history-filters" role="group" aria-label="Which moves to show">
          {filters.map((item) => (
            <button
              key={item.id}
              type="button"
              className="history-filter"
              aria-pressed={direction === item.id}
              onClick={() => setDirection(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {error === '' && moves !== null && moves.length > 0 && (
        <PulseChart moves={moves} now={now} setupAt={setupAt} onInspect={onInspect} />
      )}
      {loading && moves === null && <Loader aria-label="Loading history" />}
      {error !== '' && editing === null && undoing === null && <Alert color="red">{error}</Alert>}
      {showEmpty && <p className="ledger-empty">{ledgerEmptyCopy(direction, query)}</p>}
      {error === '' && groups.length > 0 && (
        <div className="ledger-days">
          {groups.map((day) => (
            <section
              key={day.key}
              className={day.key === inspectedKey ? 'ledger-day is-inspected' : 'ledger-day'}
              aria-labelledby={`ledger-day-${day.key}`}
            >
              <h2 id={`ledger-day-${day.key}`} className="ledger-day-title">{day.heading}</h2>
              <ol className="ledger-moves">
                {day.moves.map((move) => {
                  const clock = formatMoveClock(new Date(move.at), move.source);
                  const word = directionWord(move.direction);
                  return (
                    <li key={move.id} className="ledger-move" data-openable={move.itemId ? '' : undefined} onClick={(event) => {
                      const target = event.target;
                      if (target instanceof Element && target.closest('a, button, input, [role="button"], [role="menuitem"]')) return;
                      if (move.itemId) paneHost?.openItem(move.itemId);
                    }}>
                      <span className="ledger-photo">
                        <ProductLink itemId={move.itemId} label={`Photo of ${move.productName}`}><ProductPhoto src={move.imageUrl} name={move.productName} decorative /></ProductLink>
                      </span>
                      <div className="ledger-copy">
                        <p className="ledger-name"><ProductLink itemId={move.itemId}>{move.productName}</ProductLink></p>
                        <p className="ledger-when">{clock}</p>
                        {move.groupName && <p className="ledger-group">{move.groupName}</p>}
                      </div>
                      <span className={move.direction === 'in' ? 'ledger-amount is-in' : 'ledger-amount is-out'}>
                        <span className="ledger-figure">{deltaText(move.direction, move.quantity)}</span>
                        <span className="ledger-word">{word}</span>
                      </span>
                      <Menu
                        position="bottom-end"
                        target={(props) => (
                          <ActionIcon {...props} variant="subtle" size={44} webHook="history-menu" aria-label={`Actions for ${move.productName}, ${deltaName(move.direction, move.quantity)}, ${clock}`}>
                            <KebabIcon />
                          </ActionIcon>
                        )}
                      >
                          {!quantityLocked(move, lockMoves) && (
                            <MenuItem onPress={() => { setQuantity(String(move.quantity)); setError(''); setEditing(move); }}>
                              Change quantity
                            </MenuItem>
                          )}
                          <MenuItem onPress={() => { setError(''); setUndoing(move); }}>
                            {move.direction === 'in' ? 'Undo this stock in' : 'Undo this use'}
                          </MenuItem>
                                              </Menu>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
      <Modal
        opened={editing !== null}
        onClose={() => { if (!pending) setEditing(null); }}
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
        opened={undoing !== null}
        onClose={() => { if (!pending) setUndoing(null); }}
        title={pairCopy?.title ?? undo?.title ?? 'Undo this move?'}
      >
        {(pairCopy ?? undo) && (
          <Stack gap="sm">
            <p className="ledger-empty">{(pairCopy ?? undo)?.body}</p>
            <Collapse
              expanded={pairCopy !== null && pairCopy.hideLine !== ''}
            >
              {undoing !== null && pair && (
                <p className="ledger-empty">{pairUndoHideLine(undoing.productName)}</p>
              )}
            </Collapse>
            {error !== '' && <Alert color="red">{error}</Alert>}
            <Group gap="sm" wrap="nowrap">
              <Button variant="default" disabled={pending} style={grow} onPress={() => setUndoing(null)}>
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
