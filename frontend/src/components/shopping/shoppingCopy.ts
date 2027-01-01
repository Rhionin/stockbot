const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** "Monday" for a day inside the past week, otherwise a short date. */
export function sentOnLabel(iso: string | undefined, now: Date = new Date()): string {
  if (iso === undefined || iso === '') return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const age = now.getTime() - at.getTime();
  if (age >= 0 && age < WEEK_MS) return DAY_NAMES[at.getDay()] ?? '';
  return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const sentMeta = (count: number, iso: string | undefined, now?: Date): string => {
  const when = sentOnLabel(iso, now);
  return when === '' ? `Sent ${count}` : `Sent ${count} on ${when}`;
};

/** Dollars typed by the owner ("8.99", "$8.99") to whole cents; null when it isn't a price. */
export function dollarsToCents(text: string): number | null {
  const cleaned = text.trim().replace(/^\$/, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

export const itemsPhrase = (count: number): string => `${count} ${count === 1 ? 'item' : 'items'}`;

export const SHOPPING_TIP_KEY = 'stockbot:shopping-send-tip-dismissed';
export const SHOPPING_TIP = "Send to Kroger adds the whole list at once. You don't need to tick anything.";

/** Needs attention: marks an item flagged for a missing barcode the same way as the item's switch. */
// Proposed wording (CJ is still choosing; swap here): the "No barcode (n)" heading names the problem, the button answers it.
export const NO_BARCODE_BUTTON = 'Not needed';
export const noBarcodeButtonAria = (name: string) => `${name} doesn't have a barcode`;
export const NO_BARCODE_FAILED = 'Unable to mark this item. Try again.';
export const NO_BARCODE_MARKED = "Marked as not having a barcode. Send skips it.";
export const NO_BARCODE_UNDO_FAILED = "Couldn't undo. Turn off \"Doesn't have a barcode\" on the item.";
// CJ approved this wording (Jan 1 2027, issue 1325).
export const emptyStoreChip = (storeName: string): string => `Nothing on the list is for ${storeName} yet.`;
