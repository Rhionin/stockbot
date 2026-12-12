import { useEffect, useRef, useState, type RefObject } from 'react';
import type { TextInputHandle } from '@stockbot/ui/primitives';
import { updateScanEntry } from '../../api/client';
import { clearOfflineNotice } from './offlineNotice';
import { expiryDateToISOString } from './queueUtils';
import { heldByBanner } from './scanEntryErrors';

// A zero timestamp clears expires_at. JSON null leaves the stored date unchanged.
const CLEARED_EXPIRY_ISO = '0001-01-01T00:00:00.000Z';

const expiryDatePart = (expiresAt: string | null): string =>
  expiresAt === null ? '' : expiresAt.substring(0, 10);

export interface ExpiryEditor {
  draft: string;
  committed: string;
  open: boolean;
  error: string;
  setDraft: (text: string) => void;
  onBlur: () => Promise<void>;
  openEditor: () => void;
  closeEditor: () => void;
  clear: () => Promise<void>;
}

/** Holds a scan's expiration date editor and saves the date on blur. */
export function useExpiryEditor(
  entryId: string,
  expiresAt: string | null,
  closeOnSave: boolean,
  onChanged: () => void,
): ExpiryEditor & { inputRef: RefObject<TextInputHandle | null> } {
  const [draft, setDraftState] = useState(expiryDatePart(expiresAt));
  const [committed, setCommitted] = useState(expiryDatePart(expiresAt));
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<TextInputHandle>(null);

  useEffect(() => {
    // Deliberate prop->draft sync: reset the controlled draft when the server value changes.
    const next = expiryDatePart(expiresAt);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraftState(next);
    setCommitted(next);
  }, [expiresAt]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
  }, [open]);

  const setDraft = (text: string) => {
    setDraftState(text);
    setError('');
  };

  const onBlur = async () => {
    if (draft !== committed) {
      try {
        const nextExpiresAt = draft === '' ? CLEARED_EXPIRY_ISO : expiryDateToISOString(draft);
        await updateScanEntry(entryId, { expiresAt: nextExpiresAt });
        setCommitted(draft);
        setError('');
        clearOfflineNotice();
        onChanged();
      } catch (requestError) {
        if (heldByBanner(requestError)) {
          setDraftState(committed);
          return;
        }
        setError('Unable to update expiration date.');
        setDraftState(committed);
        return;
      }
    }
    if (closeOnSave) {
      setOpen(false);
    }
  };

  const openEditor = () => {
    setError('');
    setOpen(true);
  };

  const closeEditor = () => {
    setDraftState(committed);
    setError('');
    setOpen(false);
  };

  const clear = async () => {
    setError('');
    try {
      await updateScanEntry(entryId, { expiresAt: CLEARED_EXPIRY_ISO });
      setDraftState('');
      setCommitted('');
      setOpen(false);
      clearOfflineNotice();
      onChanged();
    } catch (requestError) {
      if (heldByBanner(requestError)) return;
      setError('Unable to update expiration date.');
    }
  };

  return { draft, committed, open, error, inputRef, setDraft, onBlur, openEditor, closeEditor, clear };
}
