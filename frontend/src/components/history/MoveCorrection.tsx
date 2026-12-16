import { useContext, useState, type ReactNode } from 'react';
import {
  ActionIcon, Alert, Button, Collapse, Group, Menu, MenuItem, Modal, NumberInput, Stack,
} from '@stockbot/ui/primitives';
import { setMoveQuantity, undoMove } from '../../api/client';
import { inlineFailure, pairStockInMoveId, pairUndoCopy, pairUndoHideLine, quantityLocked } from '@stockbot/shared/contract';
import type { HistoryMove } from '@stockbot/shared/types';
import { PaneContext } from '../inventory/paneContext';
import { quantityPrompt, undoCopy } from './format';
import { KebabIcon } from './KebabIcon';
import { usePairHideLine } from './pairUndoPreview';

const grow = { flex: 1 };

export interface MoveCorrectionOptions {
  /** The moves a backfill pair is matched against, so a paired move's quantity stays locked. */
  moves: readonly HistoryMove[];
  /** Runs after a quantity change or undo is saved. */
  onCorrected: () => Promise<void> | void;
  /** Inside the item pane each dialog is a pane overlay, so Back closes only the dialog. */
  paneOverlay?: boolean;
  /** Greys out the row menu, such as while the page shows a saved copy. */
  disabled?: boolean;
}

export interface MoveCorrection {
  menu: (move: HistoryMove, label: string) => ReactNode;
  dialogs: ReactNode;
}

/**
 * One correction flow for a stock movement, shared by the household History
 * page and an item's recent activity: Change quantity, or Undo with its effect
 * on stock (and on a linked backfill pair) explained before confirming.
 */
export function useMoveCorrection({ moves, onCorrected, paneOverlay = false, disabled = false }: MoveCorrectionOptions): MoveCorrection {
  const pane = useContext(PaneContext);
  const inlinePane = paneOverlay && pane !== null;
  const [editing, setEditing] = useState<HistoryMove | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [undoing, setUndoing] = useState<HistoryMove | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const editingVisible = editing !== null && (!inlinePane || pane.state?.overlay === 'history-edit');
  const undoingVisible = undoing !== null && (!inlinePane || pane.state?.overlay === 'history-undo');
  const closeEditing = () => { setEditing(null); if (inlinePane && pane.state?.overlay === 'history-edit') pane.close(); };
  const closeUndoing = () => { setUndoing(null); if (inlinePane && pane.state?.overlay === 'history-undo') pane.close(); };

  const startEdit = (move: HistoryMove) => {
    setQuantity(String(move.quantity));
    setError('');
    setEditing(move);
    if (inlinePane) pane.openChild('history-edit');
  };
  const startUndo = (move: HistoryMove) => {
    setError('');
    setUndoing(move);
    if (inlinePane) pane.openChild('history-undo');
  };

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
      await onCorrected();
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
      await onCorrected();
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to undo that move.') ?? '');
    } finally {
      setPending(false);
    }
  };

  const lockMoves = [...moves];
  const pair = undoing !== null && quantityLocked(undoing, lockMoves);
  const stockInMoveId = pair ? pairStockInMoveId(undoing, lockMoves) : '';
  const hideLine = usePairHideLine(stockInMoveId);
  const pairCopy = pair
    ? pairUndoCopy(undoing.productName, hideLine ? true : undefined)
    : null;
  const undo = undoing !== null && !pair ? undoCopy(undoing.direction, undoing.quantity) : null;

  const menu = (move: HistoryMove, label: string) => (
    <Menu
      position="bottom-end"
      target={(props) => (
        <ActionIcon {...props} disabled={disabled} variant="subtle" size={44} webHook="history-menu" aria-label={label}>
          <KebabIcon />
        </ActionIcon>
      )}
    >
      {!quantityLocked(move, lockMoves) && (
        <MenuItem onPress={() => startEdit(move)}>Change quantity</MenuItem>
      )}
      <MenuItem onPress={() => startUndo(move)}>
        {move.direction === 'in' ? 'Undo this stock in' : 'Undo this use'}
      </MenuItem>
    </Menu>
  );

  const dialogs = (
    <>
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
            <Collapse expanded={pairCopy !== null && pairCopy.hideLine !== ''}>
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
    </>
  );

  return { menu, dialogs };
}
