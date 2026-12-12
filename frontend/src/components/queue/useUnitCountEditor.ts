import { useEffect, useRef, useState, type RefObject } from 'react';
import type { NumberInputValue, TextInputHandle } from '@stockbot/ui/primitives';
import { updateScanEntry } from '../../api/client';
import { clearOfflineNotice } from './offlineNotice';
import { isValidUnitCount } from './queueUtils';
import { heldByBanner } from './scanEntryErrors';

// A burst of plus or minus taps updates the number immediately and saves the
// latest count once the taps pause.
const UNIT_COUNT_SAVE_DELAY_MS = 200;

export interface UnitCountEditor {
  draft: number;
  error: string;
  startSave: () => Promise<void> | undefined;
  adjust: (delta: number) => void;
  onChange: (value: NumberInputValue) => void;
  onBlur: () => void;
  onKeyDown: (key: string) => void;
}

/** Holds a scan's unit-count stepper draft and saves it once taps pause. */
export function useUnitCountEditor(entryId: string, unitCount: number, onChanged: () => void): UnitCountEditor & { inputRef: RefObject<TextInputHandle | null> } {
  const [draft, setDraft] = useState(unitCount);
  const [error, setError] = useState('');
  const draftRef = useRef(unitCount);
  const confirmedRef = useRef(unitCount);
  const saveTimer = useRef(0);
  const saveGeneration = useRef(0);
  const inputRef = useRef<TextInputHandle>(null);

  // A refresh can echo a count the user has already moved past. Applying that
  // echo snaps the stepper backward and shifts the control under their finger.
  useEffect(() => {
    if (draftRef.current !== confirmedRef.current && unitCount !== draftRef.current) {
      return;
    }
    // Deliberate prop->draft sync: reset the controlled draft when the server value changes.
    setDraft(unitCount);
    draftRef.current = unitCount;
    confirmedRef.current = unitCount;
  }, [unitCount]);

  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  const clearSaveTimer = () => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = 0;
  };

  async function persist(next: number) {
    clearSaveTimer();
    if (!isValidUnitCount(next)) {
      draftRef.current = confirmedRef.current;
      setDraft(confirmedRef.current);
      return;
    }
    if (next === confirmedRef.current) return;
    const generation = ++saveGeneration.current;
    try {
      await updateScanEntry(entryId, { unitCount: next });
      if (generation !== saveGeneration.current) return;
      // A newer tap landed while this save was in flight. Keep that number
      // and send it next. confirmedRef stays on the last count the queue
      // has actually shown, so an older refresh cannot snap the stepper back.
      if (draftRef.current !== next) {
        void persist(draftRef.current);
        return;
      }
      setError('');
      clearOfflineNotice();
      onChanged();
    } catch (requestError) {
      if (generation !== saveGeneration.current || draftRef.current !== next) return;
      if (heldByBanner(requestError)) {
        draftRef.current = confirmedRef.current;
        setDraft(confirmedRef.current);
        return;
      }
      setError('Unable to update unit count.');
      draftRef.current = confirmedRef.current;
      setDraft(confirmedRef.current);
    }
  }

  // Undefined when the stepper is already saved, so Confirm can start in this turn.
  const startSave = (): Promise<void> | undefined => {
    clearSaveTimer();
    const current = draftRef.current;
    if (!isValidUnitCount(current) || current === confirmedRef.current) return undefined;
    return persist(current);
  };

  const schedulePersist = () => {
    clearSaveTimer();
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = 0;
      void persist(draftRef.current);
    }, UNIT_COUNT_SAVE_DELAY_MS);
  };

  const onBlur = () => {
    clearSaveTimer();
    void persist(draftRef.current);
  };

  const adjust = (delta: number) => {
    const base = isValidUnitCount(draftRef.current) ? draftRef.current : confirmedRef.current;
    const next = base + delta;
    if (!isValidUnitCount(next)) return;
    draftRef.current = next;
    setDraft(next);
    setError('');
    schedulePersist();
  };

  const onKeyDown = (key: string) => {
    if (key === 'Enter') inputRef.current?.blur();
  };

  const onChange = (value: NumberInputValue) => {
    const next = value === '' ? confirmedRef.current : Number(value);
    draftRef.current = next;
    setDraft(next);
    if (value === '') return;
    setError('');
    // Typing a count schedules the same save as +/−, including a value the
    // field accepts without blurring.
    if (isValidUnitCount(next)) schedulePersist();
  };

  return { draft, error, inputRef, startSave, adjust, onChange, onBlur, onKeyDown };
}
