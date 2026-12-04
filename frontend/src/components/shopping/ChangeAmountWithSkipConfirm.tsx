import { NumberInput, Stack, Text } from '@stockbot/ui/primitives';
import { webStyle } from '@stockbot/ui/theme';
import type { ShoppingGroupTargetLike } from '@stockbot/shared/shoppingRestockGate';
import {
  ZERO_FOR_TRIP_CHANGE_AMOUNT_LABEL,
  ZERO_FOR_TRIP_INLINE_CONFIRM,
} from '@stockbot/shared/zeroForTripCopy';
import { shouldShowZeroForTripNudge, type RestockNudgeTarget } from '@stockbot/shared/zeroForTripNudge';
import type { RestockSnapshot } from '../../restock/types';
import { ZeroForTripNudge, type ZeroForTripNudgeProps } from './ZeroForTripNudge';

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
  nudge,
}: ChangeAmountWithSkipConfirmProps) {
  const showNudge = showInlineConfirm && nudge != null && shouldShowZeroForTripNudge(line, restock, groups);

  return (
    <Stack gap={6} webHook="zero-for-trip-change-amount-block">
      <NumberInput
        id={`change-amount-${entryId}`}
        size="xs"
        label={ZERO_FOR_TRIP_CHANGE_AMOUNT_LABEL}
        aria-label={`${ZERO_FOR_TRIP_CHANGE_AMOUNT_LABEL} for ${productName}`}
        min={0}
        max={999}
        step={1}
        allowDecimal={false}
        defaultValue={defaultQuantity}
        key={inputKey}
        onBlur={onBlurSave}
        style={{ width: 120 }}
        webHook="zero-for-trip-change-amount-input"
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