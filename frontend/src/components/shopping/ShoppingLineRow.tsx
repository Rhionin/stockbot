import { ActionIcon, Badge, Group, Menu, MenuItem, Stack, Text } from '@stockbot/ui/primitives';
import type { ShoppingListEntry } from '@stockbot/shared/types';
import { ProductLink } from '../inventory/ProductLink';
import { groupGoalCopy } from '../groups/groupGoalCopy';
import { onHandState } from '../../stockState';
import type { RestockSnapshot } from '../../restock/types';
import { ShoppingListEditedTag } from './ShoppingListEditedTag';
import { TripBuyPicker } from './TripBuyPicker';
import { ChangeAmountWithSkipConfirm } from './ChangeAmountWithSkipConfirm';
import type { ShoppingGroupTargetLike } from '@stockbot/shared/shoppingRestockGate';
import type { ZeroForTripNudgeProps } from './ZeroForTripNudge';
import { currentAuthSession } from '../../api/client';

export interface ShoppingLineRowProps {
  entry: ShoppingListEntry;
  productName: string;
  unit: string;
  restock: RestockSnapshot | null;
  groups: ShoppingGroupTargetLike[];
  /** Why the row is in the cart section: "Sent 2 on Monday". Empty for lines still to send. */
  sentNote: string;
  canEditAmount: boolean;
  showInlineSkip: boolean;
  hasRestockRow: boolean;
  groupSettingsId?: string;
  categoryName?: string;
  swapBusy: boolean;
  swapError?: string;
  nudge: Pick<ZeroForTripNudgeProps, 'offline' | 'loading' | 'error' | 'onDontRestock'>;
  onAdjust: (value: number | string) => void;
  onSwap: (itemId: string) => void;
  onChangeTarget: () => void;
  onDontRestock: () => void;
  onDontRestockCategory: () => void;
  onNoteSale: () => void;
  onRemove: () => void;
}

export const ShoppingLineRow = (props: ShoppingLineRowProps) => {
  const { entry, productName, unit, restock } = props;
  const title = entry.group ? entry.group.name : productName;
  const onHandCount = entry.basis?.instanceCount ?? entry.planBasis?.onHand;
  const targetQuantity = entry.basis?.targetQuantity
    ?? (entry.planBasis?.target.kind === 'amount' ? entry.planBasis.target.value : undefined);
  const stockKind = onHandCount === undefined ? undefined : onHandState(onHandCount, targetQuantity);
  const replacing = (entry.basis?.consumedUnits ?? 0) > 0 ? entry.basis?.consumedUnits : entry.planBasis?.replacing;
  const why = replacing !== undefined && replacing > 0
    ? `, replacing ${replacing} you used`
    : targetQuantity !== undefined && targetQuantity > 0 ? `, keeping ${targetQuantity}` : '';
  const exceptionSource = entry.source === 'manual' ? 'Added by you' : '';
  const hasSale = entry.note !== '' && /sale/i.test(entry.note);
  return (
    <div className="shopping-row" data-ui="shopping-row" role="group" aria-label={productName}>
      <Stack gap={4}>
        <div className="shopping-row__main">
        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
        <Group gap="xs" align="center" justify="space-between" wrap="nowrap">
          <Group gap="xs" align="center">
            <Text fw={600}><ProductLink itemId={entry.itemId}>{title}</ProductLink></Text>
            {entry.touched && entry.edited && (
              <ShoppingListEditedTag edited={entry.edited} session={currentAuthSession()} />
            )}
          </Group>
          {entry.id !== '' && (
            <Menu
              position="bottom-end"
              target={(targetProps) => (
                <ActionIcon {...targetProps} variant="subtle" aria-label={`Actions for ${productName}`}>
                  <Text span aria-hidden>⋮</Text>
                </ActionIcon>
              )}
            >
              {entry.group && !entry.group.ruleConfirmed && (
                <MenuItem to={`/groups/${entry.group.id}#keep`}>Pick a group rule…</MenuItem>
              )}
              {props.hasRestockRow && (props.groupSettingsId ? (
                <MenuItem to={`/groups/${props.groupSettingsId}#keep`}>{groupGoalCopy.openGroupSettings}</MenuItem>
              ) : (
                <MenuItem onPress={props.onChangeTarget}>Change target…</MenuItem>
              ))}
              {props.hasRestockRow && (
                <MenuItem onPress={props.onDontRestock}>{`Don't restock ${productName}`}</MenuItem>
              )}
              {props.hasRestockRow && props.categoryName !== undefined && (
                <MenuItem onPress={props.onDontRestockCategory}>{`Don't restock ${props.categoryName}…`}</MenuItem>
              )}
              <MenuItem onPress={props.onNoteSale}>Note a sale on this item</MenuItem>
              <MenuItem color="red" onPress={props.onRemove}>{`Remove ${productName}`}</MenuItem>
            </Menu>
          )}
        </Group>
        <Text size="xs" c="dimmed" webHook="shopping-row-meta">
          {props.sentNote !== '' && <span>{props.sentNote}</span>}
          {onHandCount !== undefined && stockKind !== undefined && (
            <>
              {props.sentNote !== '' ? ' · ' : ''}
              <span className="shopping-row__on-hand" data-stock-state={stockKind}>{`${onHandCount} on hand`}</span>
              {why}
            </>
          )}
          {exceptionSource !== '' ? ` · ${exceptionSource}` : ''}
          {hasSale ? ' · ' : ''}
          {hasSale && <Badge variant="light" color="teal">{entry.note}</Badge>}
        </Text>
        {entry.note !== '' && !hasSale && !(why !== '' && /^replacing \d+ you used$/i.test(entry.note)) && <Text size="sm" c="dimmed">{entry.note}</Text>}
        </Stack>
        {props.canEditAmount ? (
          <ChangeAmountWithSkipConfirm
            entryId={entry.id}
            productName={productName}
            line={{
              itemId: entry.itemId,
              groupId: entry.group?.id,
              productName,
              groupName: entry.group?.name,
            }}
            restock={restock}
            groups={props.groups}
            defaultQuantity={entry.quantity}
            inputKey={`${entry.id}-${entry.quantity}-${props.showInlineSkip}`}
            showInlineConfirm={props.showInlineSkip}
            onBlurSave={props.onAdjust}
            nudge={props.nudge}
          />
        ) : (
          <div className="amount-stepper amount-stepper--readonly" aria-label={`Amount for ${productName}`} role="group">
            <Text fw={600} span>{entry.quantity} {unit}</Text>
          </div>
        )}
        </div>
        {entry.group && entry.group.members.length > 1 && entry.id !== '' && (
          <TripBuyPicker
            members={entry.group.members}
            selectedItemId={entry.itemId}
            busy={props.swapBusy}
            errorMessage={props.swapError}
            onSelect={props.onSwap}
          />
        )}
      </Stack>
    </div>
  );
};
