import { useId, useState } from 'react';
import { Alert, Button } from '@stockbot/ui/primitives';
import { addItemInstance, stockOutItem, undoMove } from '../../api/client';
import { inlineFailure, OFFLINE_SENTENCE, UnreachableError } from '@stockbot/shared/contract';
import { countPhrase } from '../groups/copy';
import { showUndo } from '../restock/undo';
import { addedOneToast, tookOutOneToast } from './noBarcodeCopy';

export interface StockActionsProps {
  itemId: string;
  productName: string;
  onHand: number;
  unit: string;
  /** Moves the on-hand count by delta and refreshes what depends on it. */
  onHandChange: (delta: number) => void;
  /** Shows the count with both actions off, while the item's details load. */
  disabled?: boolean;
}

const failureText = (error: unknown, fallback: string) =>
  inlineFailure(error, fallback) ?? (error instanceof UnreachableError ? OFFLINE_SENTENCE : '');

/** The pane's everyday actions, beside the count they change. No date is asked for. */
export function StockActions({ itemId, productName, onHand, unit, onHandChange, disabled = false }: StockActionsProps) {
  const nothingOnHandId = useId();
  const [pending, setPending] = useState<'in' | 'out' | null>(null);
  const [error, setError] = useState('');

  const undoable = (moveId: string | undefined, delta: number, detail: string) => {
    showUndo({
      detail,
      onUndo: moveId === undefined || moveId === '' ? undefined : () => {
        void undoMove(moveId)
          .then(() => onHandChange(-delta))
          .catch((requestError: unknown) => setError(failureText(requestError, 'Unable to undo.')));
      },
    });
  };

  const stockIn = async () => {
    setPending('in');
    setError('');
    try {
      const created = await addItemInstance(itemId);
      onHandChange(1);
      undoable(created.moveId, 1, addedOneToast(productName));
    } catch (requestError) {
      setError(failureText(requestError, 'Unable to stock in.'));
    } finally {
      setPending(null);
    }
  };

  const stockOut = async () => {
    setPending('out');
    setError('');
    try {
      const result = await stockOutItem(itemId);
      onHandChange(-1);
      undoable(result.stockOutMoveId, -1, tookOutOneToast(productName));
    } catch (requestError) {
      setError(failureText(requestError, 'Unable to stock out.'));
    } finally {
      setPending(null);
    }
  };

  const nothingOnHand = onHand === 0;

  return (
    <section className="item-detail-stock" aria-label="Stock">
      <div className="item-detail-stock-row">
        <p className="item-detail-onhand">
          <span>On hand</span>
          <strong className="item-detail-hand">{nothingOnHand ? 'None' : countPhrase(onHand, unit)}</strong>
        </p>
        <div className="item-detail-stock-actions">
          <Button size="lg" loading={pending === 'in'} disabled={disabled || pending !== null} onPress={() => void stockIn()}>
            Stock in
          </Button>
          <Button
            size="lg"
            variant="default"
            loading={pending === 'out'}
            disabled={disabled || nothingOnHand || pending !== null}
            aria-describedby={nothingOnHand ? nothingOnHandId : undefined}
            onPress={() => void stockOut()}
          >
            Stock out
          </Button>
        </div>
      </div>
      {nothingOnHand && <p id={nothingOnHandId} className="item-detail-note">There is nothing on hand.</p>}
      {error !== '' && <Alert color="red" py="xs">{error}</Alert>}
    </section>
  );
}
