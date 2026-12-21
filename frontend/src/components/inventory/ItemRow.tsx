import { memo, useRef } from 'react';
import { Checkbox } from '@stockbot/ui/primitives';
import type { InventoryItem } from '@stockbot/shared/types';
import { ProductPhoto } from './ProductPhoto';
import { ProductLink } from './ProductLink';
import { ShelfNote, ShelfQuantity } from './ShelfLine';
import { itemNote, packageQualifier, shelfQuantity } from './shelf';
import { stockState } from '../../stockState';

export interface ItemRowProps {
  inventoryItem: InventoryItem;
  /** Package size and unit; defaults to what the inventory read carries. */
  qualifier?: string;
  onOpen: () => void;
  notRestocked?: boolean;
  selecting?: boolean;
  highlighted?: boolean;
  checked?: boolean;
  onChecked?: (checked: boolean) => void;
  onLongPress?: () => void;
}

export const ItemRow = memo(({
  inventoryItem,
  qualifier,
  onOpen,
  notRestocked = false,
  selecting = false,
  highlighted = false,
  checked = false,
  onChecked,
  onLongPress,
}: ItemRowProps) => {
  const { item, nearExpiryCount, expiredCount, instanceCount } = inventoryItem;
  const product = item.product;
  const stock = stockState(instanceCount);
  const note = itemNote({ nearExpiryCount, expiredCount, notRestocked, qualifier: qualifier ?? packageQualifier(product) });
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
  const interceptLink = (event: { preventDefault: () => void }) => {
    if (longPressFired.current || selecting) {
      event.preventDefault();
      openFromRow();
    }
  };

  return (
    <article
      className={highlighted ? 'shelf-row is-return' : 'shelf-row'}
      id={`shelf-row-${item.id}`}
      aria-current={highlighted ? 'true' : undefined}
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
        <ProductLink itemId={item.id} label={`Photo of ${item.product.name}`} onActivate={openFromRow} onClick={interceptLink}>
          <ProductPhoto src={product.imageUrl} name={item.product.name} />
        </ProductLink>
        <div className="shelf-copy">
          <ProductLink
            itemId={item.id}
            id={`shelf-open-${item.id}`}
            className="shelf-open"
            label={`Details for ${item.product.name}`}
            onActivate={openFromRow}
            onClick={interceptLink}
          >
            <h2 className="shelf-name" title={item.product.name}>{item.product.name}</h2>
          </ProductLink>
          <ShelfNote note={note} />
        </div>
        <ShelfQuantity value={shelfQuantity(instanceCount, product.unitOfMeasure)} />
      </div>
    </article>
  );
});

ItemRow.displayName = 'ItemRow';
