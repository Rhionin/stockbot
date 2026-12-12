import type { ShoppingListEntry } from '@stockbot/shared/types';

type ShoppingListEntryCore = Pick<ShoppingListEntry, 'id' | 'itemId' | 'quantity' | 'source' | 'purchasedAt'>;

/**
 * A shopping-list row with the fields the server always sends, filled the way
 * a plain unsent line on no store comes back. Tests name what they care about.
 */
export function shoppingListEntry(fields: ShoppingListEntryCore & Partial<ShoppingListEntry>): ShoppingListEntry {
  return {
    note: '',
    computedQuantity: fields.quantity,
    sent: 0,
    storeId: null,
    canSendToCart: false,
    touched: false,
    ...fields,
  };
}
