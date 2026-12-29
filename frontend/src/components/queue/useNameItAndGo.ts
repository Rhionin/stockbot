import { useEffect, useRef, useState } from 'react';
import type { ProductSummary } from '@stockbot/shared/types';
import {
  commitBackfill,
  commitScanEntry,
  createProduct,
  createProductOverride,
  lookupProduct,
  undoMove,
  updateProduct,
  updateScanEntry,
} from '../../api/client';
import {
  addedAndMarkedUsed,
  addedNamed,
  inlineFailure,
  SERVER_ERROR_FALLBACK,
  type ScanListEntry,
} from '@stockbot/shared/contract';
import { showUndo } from '../restock/undo';

/** The name field for an unknown barcode. It starts from the scan's lookup name and keeps anything typed. */
export function useUnknownName(active: boolean, barcode: string, product: ProductSummary | undefined) {
  const [name, setName] = useState('');
  const edited = useRef(false);
  const productName = product?.name;

  useEffect(() => {
    if (!active || edited.current) return;
    if (productName) {
      // The scan already carries a lookup name; typed text wins through `edited`.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setName(productName);
      return;
    }
    let current = true;
    void lookupProduct(barcode)
      .then((result) => {
        if (!current || edited.current) return;
        const looked = result.product?.name.trim() ?? '';
        if (looked !== '') setName(looked);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [active, barcode, productName]);

  const type = (text: string) => {
    edited.current = true;
    setName(text);
  };
  return { name, type };
}

export interface NameItAndGoOptions {
  entry: ScanListEntry;
  units: number;
  name: string;
  beforeSave: () => Promise<void> | undefined;
  onChanged: () => void;
  onStocked?: (productId: string) => void;
  onFailure: (requestError: unknown) => void;
}

/**
 * One tap on an unknown barcode: create the product with this barcode, point
 * the scan at it, then add the units (stock in) or add and mark them used
 * (stock out). A retry after a late failure reuses the product it made.
 */
export function useNameItAndGo(options: NameItAndGoOptions) {
  const { entry, units, name, beforeSave, onChanged, onStocked, onFailure } = options;
  const [busy, setBusy] = useState(false);
  const createdId = useRef('');

  const save = async () => {
    const trimmed = name.trim();
    if (trimmed === '' || busy) return;
    setBusy(true);
    try {
      const pending = beforeSave();
      if (pending !== undefined) await pending;
      if (createdId.current === '' && entry.productId !== null) {
        const known = entry.product;
        if (known !== undefined && known.name.trim() !== trimmed) {
          await updateProduct(entry.productId, {
            name: trimmed,
            category: known.category,
            unitOfMeasure: known.unitOfMeasure,
          });
        }
        createdId.current = entry.productId;
      }
      if (createdId.current === '') {
        const created = await createProduct({ name: trimmed, category: '', unitOfMeasure: '', barcode: entry.barcode });
        if (created.id === '') throw new Error('Created product could not be loaded.');
        createdId.current = created.id;
        await createProductOverride({ barcode: entry.barcode, productId: created.id });
      }
      const productId = createdId.current;
      await updateScanEntry(entry.id, { productId, status: 'pending' });
      if (entry.direction === 'stock_out') {
        const result = await commitBackfill(entry.id);
        const moveId = result.backfill.stockInMoveId;
        showUndo({
          detail: addedAndMarkedUsed(trimmed, units),
          onUndo: moveId === '' ? undefined : () => {
            void undoMove(moveId)
              .then(onChanged)
              .catch((requestError: unknown) => {
                const message = inlineFailure(requestError, SERVER_ERROR_FALLBACK);
                if (message !== null) showUndo({ detail: message || SERVER_ERROR_FALLBACK, color: 'red' });
              });
          },
        });
      } else if (entry.direction === 'stock_in') {
        await commitScanEntry(entry.id);
        onStocked?.(productId);
        showUndo({ detail: addedNamed(trimmed) });
      }
      onChanged();
    } catch (requestError) {
      onFailure(requestError);
    } finally {
      setBusy(false);
    }
  };

  return { busy, save };
}
