import type { HistoryPace, PaceReason, ShoppingListEntry } from '@stockbot/shared/types';

/**
 * A history pace with every number the server always sends (it writes 0 for
 * an unknown one), so a test names only the fields it cares about.
 */
export function historyPace(fields: Partial<HistoryPace> = {}): HistoryPace {
  return {
    known: false,
    daysBetweenUses: 0,
    daysLeft: 0,
    daysLeftKnown: false,
    usesSoFar: 0,
    usesNeeded: 0,
    windowDays: 0,
    windowCount: 0,
    sparkline: [],
    ...fields,
  };
}

/** A pace reason with the numbers the server always sends. */
export function paceReason(fields: Pick<PaceReason, 'kind'> & Partial<PaceReason>): PaceReason {
  return { buy: 0, target: 0, need: 0, onHand: 0, months: 0, owed: 0, ...fields };
}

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
