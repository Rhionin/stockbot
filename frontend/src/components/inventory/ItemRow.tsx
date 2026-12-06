import { memo, useRef } from 'react';
import { Badge, Checkbox, Menu, MenuDivider, MenuItem } from '@stockbot/ui/primitives';
import { RowMenuButton } from './RowMenuButton';
import type { GroupSuggestion, InventoryItem } from '@stockbot/shared/types';
import { ProvenanceBadge } from '../product/ProvenanceBadge';
import { visibleCategory } from './inventoryUtils';
import { ProductPhoto } from './ProductPhoto';
import { ProductLink } from './ProductLink';
import { stockState } from '../../stockState';

export interface ItemRowProps {
  inventoryItem: InventoryItem;
  hand: string;
  suggestion?: GroupSuggestion | null;
  onOpen: (section?: 'instances' | 'categories') => void;
  onAdd: () => void;
  onStartGroup: () => void;
  onOpenSuggestion?: () => void;
  selecting?: boolean;
  highlighted?: boolean;
  checked?: boolean;
  onChecked?: (checked: boolean) => void;
  onLongPress?: () => void;
  onViewHistory?: () => void;
  quietLine?: string;
  onRestockTarget?: () => void;
  onDontRestock?: () => void;
  dontRestockHint?: string;
  useBroaderLabel?: string;
  useBroaderHint?: string;
  onUseBroader?: () => void;
}

export const ItemRow = memo(({
  inventoryItem,
  hand,
  suggestion = null,
  onOpen,
  onAdd,
  onStartGroup,
  onOpenSuggestion,
  selecting = false,
  highlighted = false,
  checked = false,
  onChecked,
  onLongPress,
  onViewHistory,
  quietLine,
  onRestockTarget,
  onDontRestock,
  dontRestockHint,
  useBroaderLabel,
  useBroaderHint,
  onUseBroader,
}: ItemRowProps) => {
  const { item, nearExpiryCount, expiredCount } = inventoryItem;
  const category = visibleCategory(item.product.category);
  const stock = stockState(inventoryItem.instanceCount);
  const hold = useRef<number | null>(null);
  const longPressFired = useRef(false);

  const startHold = () => {
    if (!onLongPress || selecting) return;
    hold.current = window.setTimeout(() => {
      longPressFired.current = true;
      onLongPress();
    }, 500);
  };
  const clearHold = () => {
    if (hold.current !== null) {
      window.clearTimeout(hold.current);
      hold.current = null;
    }
  };
  const cancelHold = () => {
    clearHold();
    longPressFired.current = false;
  };
  const openFromRow = () => {
    if (longPressFired.current) {
      longPressFired.current = false;
      return;
    }
    if (selecting) {
      onChecked?.(!checked);
      return;
    }
    onOpen();
  };

  return (
    <article
      className={highlighted ? 'shelf-row is-return' : 'shelf-row'}
      id={`shelf-row-${item.id}`}
      data-stock={stock}
      onPointerDown={startHold}
      onPointerUp={clearHold}
      onPointerLeave={clearHold}
      onPointerCancel={cancelHold}
      onClick={(event) => {
        const target = event.target;
        if (target instanceof Element && target.closest('a, button, input, [role="button"], [role="menuitem"]')) return;
        openFromRow();
      }}
    >
      <div className="shelf-head">
        {selecting && (
          <Checkbox
            aria-label={`Select ${item.product.name}`}
            checked={checked}
            onChange={(on) => onChecked?.(on)}
            stopPointerDown
          />
        )}
        <ProductLink itemId={item.id} label={`Photo of ${item.product.name}`} onActivate={openFromRow} onClick={(event) => {
          if (longPressFired.current || selecting) { event.preventDefault(); openFromRow(); }
        }}><ProductPhoto src={item.product.imageUrl} name={item.product.name} /></ProductLink>
        <div className="shelf-copy">
          <ProductLink
            itemId={item.id}
            id={`shelf-open-${item.id}`}
            className="shelf-open"
            label={`Details for ${item.product.name}`}
            onActivate={openFromRow}
            onClick={(event) => {
              if (longPressFired.current || selecting) {
                event.preventDefault();
                openFromRow();
              }
            }}
          >
            <h2 className="shelf-name">{item.product.name}</h2>
          </ProductLink>
          {category !== null && <p className="shelf-category">{category}</p>}
          <div className="shelf-meta">
            <span>{hand}</span>
            {quietLine && (
              <span className={quietLine.startsWith('Keep') ? 'restock-quiet is-own' : 'restock-quiet'}>{quietLine}</span>
            )}
            {onViewHistory && (
              <button
                type="button"
                className="shelf-history"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={onViewHistory}
              >
                History
              </button>
            )}
            {nearExpiryCount > 0 && <Badge size="sm" color="yellow">{nearExpiryCount} near expiry</Badge>}
            {expiredCount > 0 && <Badge size="sm" color="red">{expiredCount} expired</Badge>}
          </div>
          <ProvenanceBadge quiet externalSource={item.product.externalSource} />
          {suggestion && (
            <button type="button" className="shelf-suggestion" onClick={onOpenSuggestion} onPointerDown={(event) => event.stopPropagation()}>
              {`suggested group: ${suggestion.title}`}
            </button>
          )}
        </div>
        {!selecting && (
          <Menu
            position="bottom-end"
            dropdownWebHook="bin-member-menu"
            target={(props) => (
              <RowMenuButton {...props} aria-label={`Actions for ${item.product.name}`} />
            )}
          >
            {onRestockTarget && <MenuItem onPress={onRestockTarget}>Restock target…</MenuItem>}
            {onDontRestock && (
              <MenuItem onPress={onDontRestock}>
                <span className="bin-menu-label">Don't restock</span>
                {dontRestockHint && <span className="bin-menu-hint">{dontRestockHint}</span>}
              </MenuItem>
            )}
            {onUseBroader && useBroaderLabel && (
              <MenuItem onPress={onUseBroader}>
                <span className="bin-menu-label">{useBroaderLabel}</span>
                {useBroaderHint && <span className="bin-menu-hint">{useBroaderHint}</span>}
              </MenuItem>
            )}
            {(onRestockTarget || onDontRestock) && <MenuDivider />}
            <MenuItem onPress={() => onOpen('categories')}>Categories…</MenuItem>
            <MenuItem onPress={onAdd}>Add to a group…</MenuItem>
            <MenuItem onPress={onStartGroup}>Start a group with this</MenuItem>
            <MenuItem onPress={() => onOpen('instances')}>View details</MenuItem>
          </Menu>
        )}
      </div>
    </article>
  );
});

ItemRow.displayName = 'ItemRow';
