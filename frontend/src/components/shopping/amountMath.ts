import type { ShoppingListEntry } from '@stockbot/shared/types';

/**
 * The sum behind a line's suggested amount, framed around the target:
 * at home + to buy = target. Items with no target of their own use
 * "what you had before you used some" as the target, so the numbers
 * still add up the same way.
 */
export interface AmountMath {
  onHand: number;
  target: number;
  /** How the target was set, shown beside it. */
  targetNote: string;
  /** What the list suggests buying: target − on hand. */
  suggested: number;
}

type Target = { value: number; note: string };

const monthsNote = (months: number) => (months === 1 ? "a month's worth" : `${months} months' worth`);

/** The item's own target, if it has one; null when it can't be counted in item units yet. */
function ownTarget(entry: ShoppingListEntry): Target | null | undefined {
  const target = entry.planBasis?.target;
  if (target?.kind === 'amount') return { value: target.value, note: 'your target' };
  if (target?.kind === 'months') {
    // `units` is the stock level the measured pace asks for; `par` is the household's months window, not a count.
    return target.units === undefined ? null : { value: target.units, note: monthsNote(target.value) };
  }
  if (target?.kind === 'group_amount') return null;
  const legacy = entry.planBasis === undefined ? entry.basis : undefined;
  if (legacy?.mode === 'target' && legacy.targetQuantity !== undefined) return { value: legacy.targetQuantity, note: 'your target' };
  return undefined;
}

export function amountMath(entry: ShoppingListEntry): AmountMath | null {
  const onHand = entry.planBasis?.onHand ?? entry.basis?.instanceCount;
  if (onHand === undefined) return null;
  // The suggestion the list computed, before any edit.
  const suggested = entry.adjustment === undefined ? entry.quantity : entry.computedQuantity;
  if (!Number.isInteger(suggested) || suggested < 0) return null;
  const own = ownTarget(entry);
  if (own === null) return null;
  let target: Target;
  if (own === undefined) {
    const used = entry.planBasis?.replacing ?? entry.basis?.consumedUnits ?? 0;
    target = { value: onHand + suggested, note: used > 0 && used === suggested ? `what you had before using ${used}` : 'what you had' };
  } else {
    target = own;
  }
  // Show the sum only when it adds up to what the list suggests.
  if (Math.max(0, target.value - onHand) !== suggested) return null;
  return { onHand, target: target.value, targetNote: target.note, suggested };
}
