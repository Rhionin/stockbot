import { memo, useRef, type ReactNode } from 'react';
import { Badge } from '@mantine/core';
import { Checkbox, Menu, MenuDivider, MenuItem } from '@stockbot/ui/primitives';
import { RowMenuButton } from './RowMenuButton';
import type { GroupSuggestion, InventoryItem } from '@stockbot/shared/types';
import { ProvenanceBadge } from '../product/ProvenanceBadge';
import { visibleCategory } from './inventoryUtils';
import { ProductPhoto } from './ProductPhoto';
import { stockState } from '../../stockState';

export interface ItemRowProps {
  inventoryItem: InventoryItem;
  hand: string;
  suggestion?: GroupSuggestion | null;
  selected: boolean;
  controlsId: string;
  onSelect: () => void;
  onAdd: () => void;
  onStartGroup: () => void;
  onOpenSuggestion?: () => void;
  selecting?: boolean;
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
  onCategories?: () => void;
  children?: ReactNode;
}


export const ItemRow = memo(({
  inventoryItem,
  hand,
  suggestion = null,
  selected,
  controlsId,
  onSelect,
  onAdd,
  onStartGroup,
  onOpenSuggestion,
  selecting = false,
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
  onCategories,
  children,
}: ItemRowProps) => {
  const { item, nearExpiryCount, expiredCount } = inventoryItem;
  const category = visibleCategory(item.product.category);
  const stock = stockState(inventoryItem.instanceCount);
  const hold = useRef<number | null>(null);

  const startHold = () => {
    if (!onLongPress || selecting) return;
    hold.current = window.setTimeout(() => onLongPress(), 500);
  };
  const clearHold = () => {
    if (hold.current !== null) {
      window.clearTimeout(hold.current);
      hold.current = null;
    }
  };

  return (
    <article
      className="shelf-row"
      data-stock={stock}
      onPointerDown={startHold}
      onPointerUp={clearHold}
      onPointerLeave={clearHold}
      onPointerCancel={clearHold}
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
        <ProductPhoto src={item.product.imageUrl} name={item.product.name} />
        <div className="shelf-copy">
          <h2 className="shelf-name">{item.product.name}</h2>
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
            <button type="button" className="shelf-suggestion" onClick={onOpenSuggestion}>
              {`suggested group: ${suggestion.title}`}
            </button>
          )}
        </div>
        {!selecting && (
          <Menu
            position="bottom-end"
            dropdownWebHook="bin-member-menu"
            target={(props) => <RowMenuButton {...props} aria-label={`Actions for ${item.product.name}`} />}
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
            {onCategories && <MenuItem onPress={onCategories}>Categories…</MenuItem>}
            <MenuItem onPress={onAdd}>Add to a group…</MenuItem>
            <MenuItem onPress={onStartGroup}>Start a group with this</MenuItem>
            <MenuItem aria-expanded={selected} aria-controls={controlsId} onPress={onSelect}>
              {selected ? 'Hide instances' : 'View instances'}
            </MenuItem>
          </Menu>
        )}
      </div>
      {selected && children != null && (
        <div id={controlsId} className="shelf-details">
          {children}
        </div>
      )}
    </article>
  );
});

ItemRow.displayName = 'ItemRow';
