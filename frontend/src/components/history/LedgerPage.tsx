import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useResource } from '../../utils/useResource';
import { Alert, Button, Loader, Stack, TextInput, Title } from '@stockbot/ui/primitives';
import { getHouseholdHistory } from '../../api/client';
import { inlineFailure } from '@stockbot/shared/contract';
import type { HistoryLedger } from '@stockbot/shared/types';
import { Disclosure } from '../inventory/Disclosure';
import { ProductPhoto } from '../inventory/ProductPhoto';
import { ProductLink } from '../inventory/ProductLink';
import { PaneContext, usePaneSequence } from '../inventory/paneContext';
import { useRememberedHostState } from '../inventory/listViewContext';
import {
  deltaName, deltaText, directionWord, formatMoveClock, groupMovesByDay, ledgerEmptyCopy,
} from './format';
import { useMoveCorrection } from './MoveCorrection';
import { PulseChart, type PulseInspect } from './PulseChart';
import '../groups/groups.css';
import '../inventory/shelf.css';
import './history.css';

type Direction = 'all' | 'in' | 'out';

// SQLite's default LOWER folds ASCII characters only.
const foldSearch = (value: string) => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

const filters: { id: Direction; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'in', label: 'Stocked in' },
  { id: 'out', label: 'Used' },
];

export function LedgerPage() {
  const paneHost = useContext(PaneContext);
  const [inspectedKey, setInspectedKey] = useState<string | null>(null);
  const [direction, setDirection] = useRememberedHostState<Direction>('ledger:direction', 'all');
  const [query, setQuery] = useRememberedHostState<string>('ledger:query', '');
  const history = useResource(getHouseholdHistory);
  const ledger: HistoryLedger | null = history.data ?? null;
  const loading = history.loading && history.data === undefined && history.error === undefined;
  const error = history.error === undefined ? '' : inlineFailure(history.error, 'Unable to load history.') ?? '';
  const { reload } = history;
  const lockMoves = useMemo(() => {
    const search = foldSearch(query.trim());
    return (ledger?.moves ?? []).filter((move) => search === ''
      || foldSearch(move.productName).includes(search)
      || foldSearch(move.groupName ?? '').includes(search));
  }, [ledger, query]);
  const moves = ledger === null ? null : lockMoves.filter((move) => direction === 'all' || move.direction === direction);
  const setupAt = ledger?.setupAt;

  useEffect(() => {
    window.addEventListener('stockbot:item-changed', reload);
    return () => window.removeEventListener('stockbot:item-changed', reload);
  }, [reload]);

  const onInspect = useCallback((day: PulseInspect | null) => {
    setInspectedKey(day?.key ?? null);
  }, []);

  // An open pane and Inventory refresh from the same event; this page reloads on it too.
  const correction = useMoveCorrection({
    moves: lockMoves,
    onCorrected: () => { window.dispatchEvent(new Event('stockbot:item-changed')); },
  });

  const now = new Date();
  const groups = groupMovesByDay(moves ?? [], now);
  usePaneSequence(groups.flatMap((day) => day.moves.map((move) => ({ itemId: move.itemId, name: move.productName }))),
    (ledger?.moves ?? []).map((move) => move.itemId), !loading && moves !== null);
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
      {loading && moves === null && <Loader aria-label="Loading history" />}
      {error !== '' && (
        <>
          <Alert color="red">{error}</Alert>
          <Button variant="default" onPress={reload}>Try again</Button>
        </>
      )}
      {showEmpty && (
        <>
          <p className="ledger-empty">{ledgerEmptyCopy(direction, query)}</p>
          {query.trim() === '' && direction === 'all' ? (
            <Button size="xs" variant="light" webHook="ledger-empty-action" to="/inventory">Go to Inventory</Button>
          ) : (
            <Button variant="default" onPress={() => { setQuery(''); setDirection('all'); }}>
              {query.trim() === '' ? 'Show all moves' : 'Clear search'}
            </Button>
          )}
        </>
      )}
      {groups.length > 0 && (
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
                      {correction.menu(move, `Actions for ${move.productName}, ${deltaName(move.direction, move.quantity)}, ${clock}`)}
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
      {moves !== null && moves.length > 0 && (
        <Disclosure title="Usage trends" summary="Stocked in and used by day" className="ledger-trends">
          <PulseChart moves={moves} now={now} setupAt={setupAt} onInspect={onInspect} />
        </Disclosure>
      )}
      {correction.dialogs}
    </Stack>
  );
}
