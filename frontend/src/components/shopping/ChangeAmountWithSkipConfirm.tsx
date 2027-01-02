import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button, Drawer, Stack, Text } from '@stockbot/ui/primitives';
import { webStyle } from '@stockbot/ui/theme';
import type { ShoppingGroupTargetLike } from '@stockbot/shared/shoppingRestockGate';
import { ZERO_FOR_TRIP_INLINE_CONFIRM } from '@stockbot/shared/zeroForTripCopy';
import { shouldShowZeroForTripNudge, type RestockNudgeTarget } from '@stockbot/shared/zeroForTripNudge';
import type { RestockSnapshot } from '../../restock/types';
import { ZeroForTripNudge, type ZeroForTripNudgeProps } from './ZeroForTripNudge';
import { usePhoneLayout } from './usePhoneLayout';
import type { AmountMath } from './amountMath';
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
  /** The sum behind the suggestion (at home, target, gap), shown in the phone sheet. */
  math?: AmountMath | null;
  /** The item's unit, such as "bags"; empty when it has none. */
  unit?: string;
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
  math,
  unit = '',
}: ChangeAmountWithSkipConfirmProps) {
  const showNudge = showInlineConfirm && nudge != null && shouldShowZeroForTripNudge(line, restock, groups);
  const phone = usePhoneLayout();

  return (
    <Stack gap={6} webHook="zero-for-trip-change-amount-block">
      {phone ? (
        <AmountChip
          inputKey={inputKey}
          productName={productName}
          entryId={entryId}
          defaultQuantity={defaultQuantity}
          saveDelayMs={saveDelayMs}
          onSave={onBlurSave}
          math={math ?? null}
          unit={unit}
        />
      ) : (
        <AmountStepper
          key={inputKey}
          productName={productName}
          entryId={entryId}
          defaultQuantity={defaultQuantity}
          saveDelayMs={saveDelayMs}
          onSave={onBlurSave}
        />
      )}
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

const withUnit = (n: number | string, unit: string) => (unit === '' ? String(n) : `${n} ${unit}`);

/**
 * On phones the stepper takes too much of the row, so the row shows the amount as a small
 * "Buy 5" chip. Tapping it opens a bottom sheet that shows the sum behind the suggestion
 * (at home + to buy = target) and the stepper; closing the sheet saves.
 */
function AmountChip({
  inputKey,
  productName,
  entryId,
  defaultQuantity,
  saveDelayMs,
  onSave,
  math,
  unit,
}: {
  inputKey: string;
  productName: string;
  entryId: string;
  defaultQuantity: number;
  saveDelayMs: number;
  onSave: (value: number | string) => void;
  math: AmountMath | null;
  unit: string;
}) {
  const [open, setOpen] = useState(false);
  // What the sheet's stepper shows until the saved amount comes back from the server.
  const [live, setLive] = useState<string | null>(null);
  const [savedQuantity, setSavedQuantity] = useState(defaultQuantity);
  if (savedQuantity !== defaultQuantity) {
    setSavedQuantity(defaultQuantity);
    setLive(null);
  }
  const shown = live === null ? String(defaultQuantity) : live === '' ? '0' : live;
  return (
    <>
      <button
        type="button"
        className="amount-chip"
        data-ui="shopping-amount-chip"
        aria-haspopup="dialog"
        aria-label={`Change amount for ${productName}, now ${shown}`}
        onClick={() => setOpen(true)}
      >
        <span aria-hidden>{`Buy ${shown}`}</span>
      </button>
      <Drawer
        opened={open}
        onClose={() => setOpen(false)}
        title={`${productName} to buy`}
        position="bottom"
        size="sm"
        bodyWebHook="shopping-amount-sheet"
      >
        {open && (
          <Stack gap="md">
            {math && <AmountSum math={math} unit={unit} />}
            <div className="amount-sheet__stepper">
              <Text fw={600} span>Buy</Text>
              <AmountStepper
                key={inputKey}
                productName={productName}
                entryId={entryId}
                defaultQuantity={defaultQuantity}
                saveDelayMs={saveDelayMs}
                onSave={onSave}
                onTextChange={setLive}
              />
            </div>
            {math && (
              <Text size="sm" c="dimmed" ta="center" role="status" webHook="shopping-amount-after">
                {`You'll have ${withUnit(math.onHand + Number(shown), unit)} after this trip.`}
              </Text>
            )}
            <Button fullWidth onPress={() => setOpen(false)}>Done</Button>
          </Stack>
        )}
      </Drawer>
    </>
  );
}

/** At home, the target, and the gap between them, as a small sum. */
function AmountSum({ math, unit }: { math: AmountMath; unit: string }) {
  return (
    <dl className="amount-sum" data-ui="shopping-amount-sum">
      <div className="amount-sum__row">
        <dt>At home</dt>
        <dd>{withUnit(math.onHand, unit)}</dd>
      </div>
      <div className="amount-sum__row">
        <dt>
          Target
          <span className="amount-sum__note">{math.targetNote}</span>
        </dt>
        <dd>{withUnit(math.target, unit)}</dd>
      </div>
      <div className="amount-sum__row amount-sum__row--total">
        <dt>To reach target</dt>
        <dd>{withUnit(math.suggested, unit)}</dd>
      </div>
    </dl>
  );
}

function AmountStepper({
  productName,
  entryId,
  defaultQuantity,
  saveDelayMs,
  onSave,
  onTextChange,
}: {
  productName: string;
  entryId: string;
  defaultQuantity: number;
  saveDelayMs: number;
  onSave: (value: number | string) => void;
  onTextChange?: (text: string) => void;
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
    onTextChange?.(next);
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
