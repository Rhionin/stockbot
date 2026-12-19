import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Stack, Text } from '@stockbot/ui/primitives';
import { webStyle } from '@stockbot/ui/theme';
import type { ShoppingGroupTargetLike } from '@stockbot/shared/shoppingRestockGate';
import { ZERO_FOR_TRIP_INLINE_CONFIRM } from '@stockbot/shared/zeroForTripCopy';
import { shouldShowZeroForTripNudge, type RestockNudgeTarget } from '@stockbot/shared/zeroForTripNudge';
import type { RestockSnapshot } from '../../restock/types';
import { ZeroForTripNudge, type ZeroForTripNudgeProps } from './ZeroForTripNudge';
import './amountStepper.css';

export const AMOUNT_SAVE_DELAY_MS = 600;
const MAX_AMOUNT = 999;

export type ChangeAmountWithSkipConfirmProps = {
  productName: string;
  entryId: string;
  line: RestockNudgeTarget;
  restock: RestockSnapshot | null;
  groups?: ShoppingGroupTargetLike[] | null;
  defaultQuantity: number;
  inputKey: string;
  showInlineConfirm: boolean;
  onBlurSave: (value: number | string) => void;
  saveDelayMs?: number;
  nudge?: Pick<ZeroForTripNudgeProps, 'offline' | 'loading' | 'error' | 'onDontRestock'>;
};

export function ChangeAmountWithSkipConfirm({
  productName,
  entryId,
  line,
  restock,
  groups,
  defaultQuantity,
  inputKey,
  showInlineConfirm,
  onBlurSave,
  saveDelayMs = AMOUNT_SAVE_DELAY_MS,
  nudge,
}: ChangeAmountWithSkipConfirmProps) {
  const showNudge = showInlineConfirm && nudge != null && shouldShowZeroForTripNudge(line, restock, groups);

  return (
    <Stack gap={6} webHook="zero-for-trip-change-amount-block">
      <AmountStepper
        key={inputKey}
        productName={productName}
        entryId={entryId}
        defaultQuantity={defaultQuantity}
        saveDelayMs={saveDelayMs}
        onSave={onBlurSave}
      />
      <Text
        size="sm"
        role="status"
        webHook="zero-for-trip-inline-confirm"
        aria-live="polite"
        style={webStyle({ visibility: showInlineConfirm ? 'visible' : 'hidden' })}
        aria-hidden={!showInlineConfirm}
      >
        {ZERO_FOR_TRIP_INLINE_CONFIRM}
      </Text>
      {showNudge && (
        <ZeroForTripNudge
          line={line}
          offline={nudge.offline}
          loading={nudge.loading}
          error={nudge.error}
          onDontRestock={nudge.onDontRestock}
        />
      )}
    </Stack>
  );
}

function AmountStepper({
  productName,
  entryId,
  defaultQuantity,
  saveDelayMs,
  onSave,
}: {
  productName: string;
  entryId: string;
  defaultQuantity: number;
  saveDelayMs: number;
  onSave: (value: number | string) => void;
}) {
  const [text, setText] = useState(String(defaultQuantity));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<string | null>(null);
  const saved = useRef<string | null>(null);
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  const flush = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const value = pending.current;
    pending.current = null;
    if (value !== null) {
      saved.current = value;
      onSaveRef.current(value);
    }
  };
  const onBlur = () => {
    if (pending.current === null && saved.current !== text) pending.current = text;
    flush();
  };
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });
  useEffect(() => () => flushRef.current(), []);

  const change = (next: string) => {
    setText(next);
    pending.current = next;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flush, saveDelayMs);
  };
  const current = text === '' ? 0 : Number(text);
  const step = (delta: number) => {
    change(String(Math.min(MAX_AMOUNT, Math.max(0, current + delta))));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      step(1);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      step(-1);
    }
  };

  return (
    <div className="amount-stepper" role="group" aria-label={`Amount for ${productName}`} data-ui="zero-for-trip-change-amount-block-stepper">
      <button
        type="button"
        className="amount-stepper__button"
        aria-label={`One less ${productName}`}
        disabled={current <= 0}
        onClick={() => step(-1)}
      >
        −
      </button>
      <input
        id={`change-amount-${entryId}`}
        className="amount-stepper__value"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={`Amount for ${productName}`}
        value={text}
        data-ui="zero-for-trip-change-amount-input"
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, '').slice(0, 3);
          change(digits);
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      />
      <button
        type="button"
        className="amount-stepper__button"
        aria-label={`One more ${productName}`}
        disabled={current >= MAX_AMOUNT}
        onClick={() => step(1)}
      >
        +
      </button>
    </div>
  );
}
