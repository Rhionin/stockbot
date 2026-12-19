import { Text } from '@stockbot/ui/primitives';
import type { OffListRow } from '@stockbot/shared/types';
import type { ShoppingGroupTargetLike } from '@stockbot/shared/shoppingRestockGate';
import {
  formatZeroForTripStatusLine,
  zeroForTripDisplayName,
  type ZeroForTripCopyFields,
} from '@stockbot/shared/zeroForTripCopy';
import { shouldShowZeroForTripNudge, type RestockNudgeTarget } from '@stockbot/shared/zeroForTripNudge';
import type { RestockSnapshot } from '../../restock/types';
import { ShoppingRowThumb } from './ShoppingRowThumb';
import { ChangeAmountWithSkipConfirm } from './ChangeAmountWithSkipConfirm';
import { ZeroForTripNudge, type ZeroForTripNudgeProps } from './ZeroForTripNudge';

export type ZeroForTripStatusBlockProps = {
  row: OffListRow;
  title: string;
  imageUrl?: string;
  actorFields: ZeroForTripCopyFields;
  restock: RestockSnapshot | null;
  groups?: ShoppingGroupTargetLike[] | null;
  changeAmount?: {
    entryId: string;
    defaultQuantity: number;
    inputKey: string;
    productName: string;
    onBlurSave: (value: number | string) => void;
  };
  nudge?: Pick<ZeroForTripNudgeProps, 'offline' | 'loading' | 'error' | 'onDontRestock'>;
};

function nudgeLineFromRow(row: OffListRow, productName: string): RestockNudgeTarget {
  const groupName = row.groupId ? row.name : undefined;
  return {
    itemId: row.itemId,
    groupId: row.groupId,
    productName,
    groupName,
  };
}

export function ZeroForTripStatusBlock({
  row,
  title,
  imageUrl,
  actorFields,
  restock,
  groups,
  changeAmount,
  nudge,
}: ZeroForTripStatusBlockProps) {
  const productName = zeroForTripDisplayName(row.name);
  const sentence = formatZeroForTripStatusLine(actorFields);
  const line = nudgeLineFromRow(row, productName);
  const showNudge = nudge != null && shouldShowZeroForTripNudge(line, restock, groups);

  return (
    <div className="shopping-row__main">
      <ShoppingRowThumb src={imageUrl} name={title} />
      <div className="shopping-row__text">
        <Text fw={600} webHook="shopping-row-name">{title}</Text>
        <Text size="xs" c="dimmed" webHook="shopping-row-meta">{sentence}</Text>
      </div>
      {changeAmount != null && (
        <ChangeAmountWithSkipConfirm
          entryId={changeAmount.entryId}
          productName={changeAmount.productName}
          line={line}
          restock={restock}
          groups={groups}
          defaultQuantity={changeAmount.defaultQuantity}
          inputKey={changeAmount.inputKey}
          showInlineConfirm
          onBlurSave={changeAmount.onBlurSave}
          nudge={showNudge ? nudge : undefined}
        />
      )}
      {changeAmount == null && showNudge && (
        <ZeroForTripNudge
          line={line}
          offline={nudge.offline}
          loading={nudge.loading}
          error={nudge.error}
          onDontRestock={nudge.onDontRestock}
        />
      )}
    </div>
  );
}