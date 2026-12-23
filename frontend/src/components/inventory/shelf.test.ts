import { describe, expect, it } from 'vitest';
import type { GroupSuggestion, InventoryItem, Product, ProductGroup } from '@stockbot/shared/types';
import { goalTarget, syntheticGroup } from '../groups/syntheticGroup';
import { buildShelf, filterShelf, groupsForShelf, itemNote, packageQualifier, shelfQuantity, suggestedDestinations } from './shelf';

const product = (id: string, name: string, extra: Partial<Product> = {}): Product => ({
  id,
  name,
  category: 'Drinks',
  unitOfMeasure: 'canister',
  createdAt: '2026-01-01T00:00:00Z',
  ...extra,
});

const item = (id: string, name: string, extra: Partial<InventoryItem> = {}): InventoryItem => ({
  item: {
    id,
    userId: 'user-1',
    productId: id,
    product: product(id, name),
    targetQuantity: null,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 1,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
  ...extra,
});

const powder = (): ProductGroup => syntheticGroup({
  id: 'powder',
  name: 'Gatorade powder',
  rule: 'favorite',
  ruleConfirmed: true,
  pinnedProductId: 'lemon',
  quantity: 48,
  dimension: 'mass',
  target: goalTarget({ kind: 'amount', value: 48, unit: 'oz', status: 'ok' }),
  usage: { perMonth: 16, unit: 'oz' },
  runningLow: true,
  members: [
    { productId: 'lemon', itemId: 'item-lemon', name: 'Lemon-Lime', onHand: 1, sizeKind: null, size: null },
    { productId: 'glacier', itemId: 'item-glacier', name: 'Glacier Freeze', onHand: 0, sizeKind: null, size: null },
  ],
});

describe('buildShelf', () => {
  const catalog = [
    product('lemon', 'Lemon-Lime', { imageUrl: 'https://images.openfoodfacts.org/lemon.jpg', netAmount: 18, netUnit: 'oz' }),
    product('glacier', 'Glacier Freeze', { imageUrl: 'https://images.openfoodfacts.org/glacier.jpg', netAmount: 50, netUnit: 'oz' }),
  ];
  const suggestions: GroupSuggestion[] = [{
    id: 'sug-oat',
    kind: 'from_old_plan',
    title: 'Plant milks',
    status: 'open',
    existingGroupId: 'milks',
    members: [
      { productId: 'oat', name: 'Oat milk', included: true, caution: '' },
      { productId: 'almond', name: 'Almond milk', included: true, caution: '' },
    ],
  }];

  const rows = () => buildShelf({
    items: [item('lemon', 'Lemon-Lime'), item('oat', 'Oat milk', { instanceCount: 0 })],
    groups: [powder(), syntheticGroup({
      id: 'milks',
      name: 'Milks',
      ruleConfirmed: true,
      members: [{ productId: 'almond', itemId: 'item-almond', name: 'Almond milk', onHand: 1, sizeKind: null, size: null }],
    })],
    suggestions,
    catalog,
    householdMonths: 3,
  });

  it('uses the favorite photo and the pooled quantity in its real unit', () => {
    const group = rows().find((row) => row.kind === 'group' && row.id === 'powder');
    expect(group?.kind).toBe('group');
    if (group?.kind !== 'group') return;
    expect(group.photoSrc).toBe('https://images.openfoodfacts.org/lemon.jpg');
    expect(group.photoName).toBe('Lemon-Lime');
    expect(group.quantity).toBe('18 oz');
    expect(group.pooled).toBe(true);
    expect(group.note).toEqual({ text: `Pooled group · ${group.group.members.length} products`, warn: false });
  });

  it('falls back to any member photo when the favorite has none', () => {
    const bare = powder();
    const group = buildShelf({
      items: [],
      groups: [bare],
      suggestions: [],
      catalog: [product('glacier', 'Glacier Freeze', { imageUrl: 'https://images.openfoodfacts.org/glacier.jpg' })],
      householdMonths: 3,
    })[0];
    expect(group?.kind).toBe('group');
    if (group?.kind !== 'group') return;
    expect(group.photoSrc).toBe('https://images.openfoodfacts.org/glacier.jpg');
  });

  it('keeps a grouped product out of the ungrouped rows and leaves suggestions off the row', () => {
    const built = rows();
    expect(built.some((row) => row.kind === 'item' && row.item.item.productId === 'lemon')).toBe(false);
    const oat = built.find((row) => row.kind === 'item');
    expect(oat).toEqual({ kind: 'item', id: 'oat', item: expect.anything() as unknown, barcodes: [], qualifier: expect.any(String) as unknown });
  });

  it('takes an item row\'s package size from the catalog, since the inventory read has none', () => {
    const built = buildShelf({
      items: [item('soup', 'Tomato soup')],
      groups: [],
      suggestions: [],
      catalog: [product('soup', 'Tomato soup', { unitOfMeasure: 'can', netAmount: 15, netUnit: 'oz' })],
      householdMonths: 3,
    });
    expect(built).toEqual([expect.objectContaining({ kind: 'item', qualifier: '15 oz canister' })]);
    const bare = buildShelf({ items: [item('soup', 'Tomato soup')], groups: [], suggestions: [], catalog: [], householdMonths: 3 });
    expect(bare).toEqual([expect.objectContaining({ kind: 'item', qualifier: '' })]);
  });

  it('counts packages when the members cannot be pooled by size', () => {
    const milks = rows().find((row) => row.id === 'milks');
    expect(milks?.kind === 'group' && milks.quantity).toBe('1');
    expect(milks?.kind === 'group' && milks.pooled).toBe(false);
  });

  it('filters running low, groups, ungrouped, and search', () => {
    const built = rows();
    expect(filterShelf(built, '', 'low').map((row) => row.id)).toEqual(['powder', 'oat']);
    expect(filterShelf(built, '', 'groups').every((row) => row.kind === 'group')).toBe(true);
    expect(filterShelf(built, '', 'ungrouped').map((row) => row.id)).toEqual(['oat']);
    expect(filterShelf(built, 'glacier', 'all').map((row) => row.id)).toEqual(['powder']);
    expect(filterShelf(built, 'bakery', 'all')).toEqual([]);
  });

  it('finds a product or group by barcode, in full or by its last digits', () => {
    const built = buildShelf({
      items: [item('oat', 'Oat milk'), item('rice', 'Rice'), item('lemon', 'Lemon-Lime')],
      groups: [powder()],
      suggestions: [],
      catalog: [
        product('oat', 'Oat milk', { barcodes: ['0012345678905'] }),
        product('rice', 'Rice', { barcodes: ['0099999678905'] }),
        product('lemon', 'Lemon-Lime', { barcodes: ['0055550001111'] }),
      ],
      householdMonths: 3,
    });
    expect(filterShelf(built, '0012345678905', 'all').map((row) => row.id)).toEqual(['oat']);
    expect(filterShelf(built, ' 678905 ', 'all').map((row) => row.id)).toEqual(['oat', 'rice']);
    expect(filterShelf(built, '001111', 'all').map((row) => row.id)).toEqual(['powder']);
    expect(filterShelf(built, '000000', 'all')).toEqual([]);
    expect(filterShelf(built, '1111', 'all')).toEqual([]);
  });

  it('notes Pick a rule only while the rule is unset', () => {
    const confirmed = buildShelf({
      items: [],
      groups: [{ ...powder(), rule: 'same_as_ran_out', ruleConfirmed: true, pinnedProductId: undefined, quantity: undefined, usage: null }],
      suggestions: [],
      catalog: [],
    })[0];
    const open = buildShelf({
      items: [],
      groups: [{ ...powder(), ruleConfirmed: false }],
      suggestions: [],
      catalog: [],
    })[0];
    expect(confirmed?.kind === 'group' && confirmed.note.text).toMatch(/^Pooled group · /);
    expect(open?.kind === 'group' && open.note.text).toBe('Pick a rule');
  });

  it('notes a goal blocker concisely and leaves the explanation to group details', () => {
    const blocked = (blockers: { productId: string; name: string; reason: 'size_missing'; sizeKind: null }[]) => buildShelf({
      items: [],
      groups: [{
        ...powder(),
        target: { kind: 'amount', value: 48, unit: 'oz', status: 'size_missing', blockers },
      }],
      suggestions: [],
      catalog: [],
    })[0];
    const one = blocked([{ productId: 'glacier', name: 'Glacier Freeze', reason: 'size_missing', sizeKind: null }]);
    const two = blocked([
      { productId: 'glacier', name: 'Glacier Freeze', reason: 'size_missing', sizeKind: null },
      { productId: 'lemon', name: 'Lemon-Lime', reason: 'size_missing', sizeKind: null },
    ]);
    expect(one?.kind === 'group' && one.note.text).toBe('Glacier Freeze needs a size');
    expect(two?.kind === 'group' && two.note.text).toBe('2 products need a size');
  });
});

describe('row lines', () => {
  it('counts packages in their own unit and says Out at zero', () => {
    expect(shelfQuantity(2, 'can')).toBe('2 cans');
    expect(shelfQuantity(1, 'box')).toBe('1 box');
    expect(shelfQuantity(3, 'box')).toBe('3 boxes');
    expect(shelfQuantity(4, '')).toBe('4');
    expect(shelfQuantity(0, 'can')).toBe('Out');
  });

  it('qualifies a product by size and unit, and only when a size is known', () => {
    expect(packageQualifier({ netAmount: 15, netUnit: 'oz', unitOfMeasure: 'can' })).toBe('15 oz can');
    expect(packageQualifier({ netAmount: 12, netUnit: 'fl oz', packCount: 6, unitOfMeasure: 'can' })).toBe('6 x 12 fl oz can');
    expect(packageQualifier({ unitOfMeasure: 'can' })).toBe('');
  });

  it('orders the note: recorded expiry, then not restocked, then the qualifier', () => {
    expect(itemNote({ nearExpiryCount: 1, expiredCount: 0, notRestocked: true, qualifier: '15 oz can' })).toEqual({ text: '1 near expiry', warn: true });
    expect(itemNote({ nearExpiryCount: 0, expiredCount: 0, notRestocked: true, qualifier: '15 oz can' })).toEqual({ text: 'Not restocked', warn: false });
    expect(itemNote({ nearExpiryCount: 0, expiredCount: 0, notRestocked: false, qualifier: '15 oz can' })).toEqual({ text: '15 oz can', warn: false });
    expect(itemNote({ nearExpiryCount: 0, expiredCount: 0, notRestocked: false, qualifier: '' })).toEqual({ text: '', warn: false });
  });
});

describe('suggestedDestinations', () => {
  it('lists the same-need group before a plain search would', () => {
    const groups: ProductGroup[] = [
      syntheticGroup({ id: 'soup', name: 'Soup', ruleConfirmed: true }),
      syntheticGroup({
        id: 'milks',
        name: 'Milks',
        ruleConfirmed: true,
        members: [{ productId: 'almond', itemId: 'item-almond', name: 'Almond milk', onHand: 1, sizeKind: null, size: null }],
      }),
    ];
    const cards: GroupSuggestion[] = [{
      id: 'sug',
      kind: 'from_old_plan',
      title: 'Plant milks',
      existingGroupId: 'milks',
      status: 'open',
      members: [{ productId: 'oat', name: 'Oat milk', included: true, caution: '' }],
    }];
    expect(suggestedDestinations('oat', cards, groups)).toEqual([
      { id: 'milks', name: 'Milks', reason: 'Suggested · same need' },
    ]);
  });
});

describe('groupsForShelf', () => {
  it('keeps an inventory summary when the group list is missing', () => {
    const inventory = item('gv', 'Green beans');
    inventory.group = {
      id: 'beans',
      name: 'Cut green beans',
      rule: 'same_as_ran_out',
      ruleConfirmed: false,
      onHand: 3,
      memberCount: 1,
      members: [{ productId: 'gv', name: 'Green beans', onHand: 3 }],
    };
    const groups = groupsForShelf([inventory], [inventory]);
    expect(groups.map((group) => group.name)).toEqual(['Cut green beans']);
  });
});
