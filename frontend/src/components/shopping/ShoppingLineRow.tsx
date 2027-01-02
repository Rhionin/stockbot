import { useContext, useState } from 'react';
import { ActionIcon, Badge, Button, Group, Menu, MenuItem, Text } from '@stockbot/ui/primitives';
import type { ShoppingListEntry } from '@stockbot/shared/types';
import { PaneContext } from '../inventory/paneContext';
import { ProductLink } from '../inventory/ProductLink';
import { useRowOpensItem } from './rowOpen';
import { groupGoalCopy } from '../groups/groupGoalCopy';
import { onHandState } from '../../stockState';
import type { RestockSnapshot } from '../../restock/types';
import { ShoppingRowThumb } from './ShoppingRowThumb';
import { TripBuyPickSheet } from './TripBuyPickSheet';
import { ChangeAmountWithSkipConfirm } from './ChangeAmountWithSkipConfirm';
import type { ShoppingGroupTargetLike } from '@stockbot/shared/shoppingRestockGate';
import type { ZeroForTripNudgeProps } from './ZeroForTripNudge';
import { usePhoneLayout } from './usePhoneLayout';
import { amountMath } from './amountMath';
import './shoppingRow.css';

export interface ShoppingLineRowProps {
  entry: ShoppingListEntry;
  productName: string;
  /** The item's own picture; a group row shows the chosen member's instead. */
  imageUrl?: string;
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
  /** Opens the Where to buy sheet for this line's group or product. */
  onWhereToBuy?: () => void;
  /** Names of the stores that carry this line. */
  storeTags?: string[];
  /** On a plain store's chip, marks the line bought everywhere. It is a button, not a checkbox, because it acts at once. */
  onBought?: () => void;
  /** On a store's chip, tags an untagged line for that store. */
  hasIt?: { label: string; onPress: () => void };
}

const GroupIcon = () => (
  <svg className="shopping-row__group-icon" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
    <rect x="1" y="1" width="4" height="4" rx="1" fill="currentColor" />
    <rect x="7" y="1" width="4" height="4" rx="1" fill="currentColor" />
    <rect x="1" y="7" width="4" height="4" rx="1" fill="currentColor" />
    <rect x="7" y="7" width="4" height="4" rx="1" fill="currentColor" />
  </svg>
);

const PickIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 6.5 8 2.5l4 4" />
    <path d="M4 9.5 8 13.5l4-4" />
  </svg>
);

/** A line whose amount can't change here; on phones it is a compact "Buy 2" so the name keeps its room. */
function ReadOnlyAmount({ productName, quantity, unit }: { productName: string; quantity: number; unit: string }) {
  const phone = usePhoneLayout();
  if (phone) {
    return (
      <div className="amount-chip amount-chip--readonly" aria-label={`Amount for ${productName}: ${quantity} ${unit}`} role="group">
        <Text fw={600} span aria-hidden>{`Buy ${quantity}`}</Text>
      </div>
    );
  }
  return (
    <div className="amount-stepper amount-stepper--readonly" aria-label={`Amount for ${productName}`} role="group">
      <Text fw={600} span>{quantity} {unit}</Text>
    </div>
  );
}

export const ShoppingLineRow = (props: ShoppingLineRowProps) => {
  const { entry, productName, unit, restock } = props;
  const pane = useContext(PaneContext);
  const [pickOpen, setPickOpen] = useState(false);
  const group = entry.group;
  const title = group ? (group.members.find((member) => member.itemId === entry.itemId)?.name ?? productName) : productName;
  const imageUrl = group ? group.members.find((member) => member.itemId === entry.itemId)?.imageUrl : props.imageUrl;
  const onHandCount = entry.basis?.instanceCount ?? entry.planBasis?.onHand;
  const targetQuantity = entry.basis?.targetQuantity
    ?? (entry.planBasis?.target.kind === 'amount' ? entry.planBasis.target.value : undefined);
  const stockKind = onHandCount === undefined ? undefined : onHandState(onHandCount, targetQuantity);
  const used = (entry.basis?.consumedUnits ?? 0) > 0 ? entry.basis?.consumedUnits : entry.planBasis?.replacing;
  const basis = used !== undefined && used > 0
    ? ` · used ${used}`
    : targetQuantity !== undefined && targetQuantity > 0 ? ` · keeping ${targetQuantity}` : '';
  const exceptionSource = entry.source === 'manual' && onHandCount !== undefined ? ' · Added by you' : '';
  const hasSale = entry.note !== '' && /sale/i.test(entry.note);
  const canPick = group !== undefined && group.members.length > 1 && entry.id !== '';
  const rowOpens = useRowOpensItem(entry.itemId);
  return (
    <div className="shopping-row" data-ui="shopping-row" role="group" aria-label={productName}>
      <div className="shopping-row__main" {...rowOpens}>
        <ShoppingRowThumb src={imageUrl} name={title} />
        <div className="shopping-row__text">
          <Text fw={600} webHook="shopping-row-name">
            <ProductLink itemId={entry.itemId} className="shopping-row__open" label={`Details for ${title}`}>{title}</ProductLink>
          </Text>
          <Text size="xs" c="dimmed" webHook="shopping-row-meta">
            {props.swapError !== undefined && props.swapError !== '' ? (
              <span className="shopping-row__error" role="alert">{props.swapError}</span>
            ) : props.sentNote !== '' ? (
              <span className="shopping-row__stat">{props.sentNote}</span>
            ) : (
              <>
                {onHandCount !== undefined && stockKind !== undefined && (
                  <span className="shopping-row__stat">
                    <span className="shopping-row__on-hand" data-stock-state={stockKind}>{`${onHandCount} on hand`}</span>
                    {basis}
                    {exceptionSource}
                  </span>
                )}
                {group && (
                  <>
                    {onHandCount !== undefined && <span className="shopping-row__sep" aria-hidden>{' · '}</span>}
                    <span className="shopping-row__group">
                      <GroupIcon />
                      <span className="shopping-row__group-name">{group.name}</span>
                    </span>
                  </>
                )}
              </>
            )}
            {props.storeTags !== undefined && props.storeTags.length > 0 && (
              <span className="shopping-row__stores" data-ui="shopping-row-stores">
                {props.storeTags.map((name) => <Badge key={name} variant="light" color="gray">{name}</Badge>)}
              </span>
            )}
            {hasSale && <Badge variant="light" color="teal" webHook="shopping-row-sale">{entry.note}</Badge>}
          </Text>
        </div>
        {canPick && (
          <ActionIcon
            variant="subtle"
            aria-label={`Pick a different ${group.name}`}
            aria-haspopup="dialog"
            style={{ width: 44, height: 44, minWidth: 44, minHeight: 44 }}
            onPress={() => setPickOpen(true)}
          >
            <PickIcon />
          </ActionIcon>
        )}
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
            math={amountMath(entry)}
            unit={unit}
          />
        ) : (
          <ReadOnlyAmount productName={productName} quantity={entry.quantity} unit={unit} />
        )}
        {entry.id !== '' && (
          <Menu
            position="bottom-end"
            target={(targetProps) => (
              <ActionIcon {...targetProps} variant="subtle" aria-label={`Actions for ${productName}`} style={{ width: 44, height: 44, minWidth: 44, minHeight: 44 }}>
                <Text span aria-hidden>⋮</Text>
              </ActionIcon>
            )}
          >
            {pane && <MenuItem onPress={() => pane.openItem(entry.itemId)}>Open item</MenuItem>}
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
            {props.onWhereToBuy && <MenuItem onPress={props.onWhereToBuy}>Where to buy</MenuItem>}
            <MenuItem onPress={props.onNoteSale}>Note a sale on this item</MenuItem>
            <MenuItem color="red" onPress={props.onRemove}>{`Remove ${productName}`}</MenuItem>
          </Menu>
        )}
      </div>
      {(props.hasIt || props.onBought) && (
        <Group gap="xs" wrap="wrap">
          {props.onBought && (
            <Button size="xs" variant="light" aria-label={`Mark ${productName} bought`} onPress={props.onBought}>Mark bought</Button>
          )}
          {props.hasIt && (
            <Button size="xs" variant="light" onPress={props.hasIt.onPress}>{props.hasIt.label}</Button>
          )}
        </Group>
      )}
      {canPick && (
        <TripBuyPickSheet
          groupName={group.name}
          members={group.members}
          selectedItemId={entry.itemId}
          usualItemId={group.usualItemId}
          busy={props.swapBusy}
          errorMessage={props.swapError}
          opened={pickOpen}
          onClose={() => setPickOpen(false)}
          onSelect={props.onSwap}
        />
      )}
    </div>
  );
};
