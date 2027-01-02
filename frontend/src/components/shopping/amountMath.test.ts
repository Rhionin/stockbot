import { describe, expect, it } from 'vitest';
import { shoppingListEntry } from '../../testFixtures/wire';
import type { ShoppingListEntry } from '@stockbot/shared/types';
import { amountMath } from './amountMath';

const entry = (fields: Partial<ShoppingListEntry> & { quantity: number }) => shoppingListEntry({ id: 'l1', itemId: 'beef', source: 'auto', purchasedAt: null, ...fields });

describe('amountMath', () => {
  it('frames a keep-N target as at home + buy = target', () => {
    const math = amountMath(entry({ quantity: 4, computedQuantity: 4, planBasis: { onHand: 2, target: { kind: 'amount', value: 6 }, short: 4 } }));
    expect(math).toEqual({ onHand: 2, target: 6, targetNote: 'your target', suggested: 4 });
  });

  it('uses a months target\'s stock level in item units as the target', () => {
    const math = amountMath(entry({ quantity: 5, computedQuantity: 5, planBasis: { onHand: 2, target: { kind: 'months', value: 2, par: 3, units: 7 }, short: 5 } }));
    expect(math).toEqual({ onHand: 2, target: 7, targetNote: "2 months' worth", suggested: 5 });
  });

  it('says "a month\'s worth" for a one-month target', () => {
    const math = amountMath(entry({ quantity: 3, computedQuantity: 3, planBasis: { onHand: 1, target: { kind: 'months', value: 1, par: 3, units: 4 }, short: 3 } }));
    expect(math?.targetNote).toBe("a month's worth");
  });

  it('shows no sum for a months target before its pace is known, whose par is only a months window', () => {
    expect(amountMath(entry({ quantity: 3, computedQuantity: 3, planBasis: { onHand: 0, target: { kind: 'months', value: 3, par: 3 }, short: 3 } }))).toBeNull();
  });

  it('does not name "before using N" when N is not the suggestion', () => {
    const math = amountMath(entry({ quantity: 4, computedQuantity: 4, planBasis: { onHand: 2, target: { kind: 'none' }, replacing: 3, short: 4 } }));
    expect(math).toEqual({ onHand: 2, target: 6, targetNote: 'what you had', suggested: 4 });
  });

  it('gives an item with no target "what you had" as its target', () => {
    const math = amountMath(entry({ quantity: 4, computedQuantity: 4, planBasis: { onHand: 2, target: { kind: 'none' }, replacing: 4, short: 4 } }));
    expect(math).toEqual({ onHand: 2, target: 6, targetNote: 'what you had before using 4', suggested: 4 });
  });

  it('keeps the suggestion, not the edit, in the sum after you change the amount', () => {
    const math = amountMath(entry({ quantity: 7, computedQuantity: 4, adjustment: 7, planBasis: { onHand: 2, target: { kind: 'amount', value: 6 }, short: 4 } }));
    expect(math?.suggested).toBe(4);
    expect(math?.target).toBe(6);
  });

  it('reads the older basis fields when there is no plan', () => {
    const math = amountMath(entry({ quantity: 2, computedQuantity: 2, basis: { mode: 'target', instanceCount: 1, consumedUnits: 0, requested: 2, targetQuantity: 3 } }));
    expect(math).toEqual({ onHand: 1, target: 3, targetNote: 'your target', suggested: 2 });
  });

  it('shows no sum when it would not add up to the suggestion', () => {
    expect(amountMath(entry({ quantity: 3, computedQuantity: 3, planBasis: { onHand: 2, target: { kind: 'amount', value: 6 }, short: 3 } }))).toBeNull();
  });

  it('shows no sum for a group goal counted in grams', () => {
    expect(amountMath(entry({ quantity: 2, computedQuantity: 2, planBasis: { onHand: 1, target: { kind: 'group_amount', goal: 900, unit: 'g' }, short: 2 } }))).toBeNull();
  });

  it('shows no sum when on-hand is unknown', () => {
    expect(amountMath(entry({ quantity: 2, computedQuantity: 2 }))).toBeNull();
  });
});
