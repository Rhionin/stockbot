import { useState } from 'react';
import { inlineFailure, type ScanListEntry } from '@stockbot/shared/contract';
import { addGroupMembers, noteGroupFromScan, updateProduct } from '../../api/client';
import { clearOfflineNotice } from './offlineNotice';

const inlineFailureMessage = (error: unknown, fallback: string): string => inlineFailure(error, fallback) ?? '';

const multipackName = /\d+\s*x\s*\d/i;

/** The group-hint buttons ("Add to group", "Not now") on a scan. */
export function useGroupHint(entry: ScanListEntry, onChanged: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hint = entry.groupHint;

  const addToGroup = async () => {
    if (hint?.groupId === undefined || entry.productId === null) return;
    setBusy(true);
    setError('');
    try {
      await addGroupMembers(hint.groupId, [entry.productId]);
      clearOfflineNotice();
      onChanged();
    } catch (requestError) {
      setError(inlineFailureMessage(requestError, 'Unable to add this to the group.'));
    } finally {
      setBusy(false);
    }
  };

  const notNow = async () => {
    if (entry.productId === null) return;
    setBusy(true);
    setError('');
    try {
      await noteGroupFromScan(entry.productId);
      clearOfflineNotice();
      onChanged();
    } catch (requestError) {
      setError(inlineFailureMessage(requestError, 'Unable to save that for later.'));
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, addToGroup, notNow };
}

/** Asks how many units a multipack holds the first time one is scanned in. */
export function usePackCount(entry: ScanListEntry, onChanged: () => void) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const remembered = entry.product?.packCount;
  const ask = entry.direction === 'stock_in'
    && entry.status === 'pending'
    && entry.productId !== null
    && entry.product != null
    && remembered == null
    && multipackName.test(entry.product.name);

  const remember = async () => {
    if (entry.productId === null || entry.product == null) return;
    const count = Number(draft);
    if (!Number.isInteger(count) || count < 1) {
      setError('Enter how many units are in the pack.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await updateProduct(entry.productId, {
        name: entry.product.name,
        category: entry.product.category,
        unitOfMeasure: entry.product.unitOfMeasure,
        packCount: count,
      });
      clearOfflineNotice();
      onChanged();
    } catch (requestError) {
      setError(inlineFailureMessage(requestError, 'Unable to remember the pack.'));
    } finally {
      setBusy(false);
    }
  };

  return { remembered, ask, draft, setDraft, error, busy, remember };
}
