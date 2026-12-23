import type { GroupSuggestion, InventoryGroup, InventoryItem, Product, ProductGroup, ProductSummary } from '@stockbot/shared/types';
import {
  countPhrase, formatAmount, formatMemberSize, memberPackage, onHandOunces, suggestionReason, type MemberPackage,
} from '../groups/copy';
import { seesawView } from '../groups/seesaw';
import { goalLabelForWarning, inventoryGroupGoalWarning, type InventoryGoalWarning } from '../groups/groupedProductGoal';

export type ShelfFilter = 'all' | 'low' | 'groups' | 'ungrouped' | 'categories' | 'restock';

export interface ShelfMember extends MemberPackage {
  imageUrl?: string;
  itemId?: string;
  nearExpiryCount: number;
  expiredCount: number;
}

/** The reserved second line of a shelf row: an exception, or a quiet identity qualifier. */
export interface RowNote {
  text: string;
  warn: boolean;
}

export interface ShelfGroupRow {
  kind: 'group';
  id: string;
  group: ProductGroup;
  members: ShelfMember[];
  photoSrc?: string;
  photoName: string;
  /** Pooled stock in its real unit ("45 oz"), or a package count when sizes don't add up. */
  quantity: string;
  /** True when quantity is a combined measure rather than a count of packages. */
  pooled: boolean;
  note: RowNote;
  goalWarning: InventoryGoalWarning | null;
}

export interface ShelfItemRow {
  kind: 'item';
  id: string;
  item: InventoryItem;
  /** Barcodes from the catalog, so search can match what is printed on the package. */
  barcodes: string[];
  /** Package size and unit ("15 oz can"); the inventory read has no size, so it comes from the catalog. */
  qualifier: string;
}

export type ShelfRow = ShelfGroupRow | ShelfItemRow;

export interface ShelfInput {
  items: InventoryItem[];
  groups: ProductGroup[];
  suggestions: GroupSuggestion[];
  catalog: Product[];
  householdMonths?: number;
}

export function parseShelfFilter(value: string | null): ShelfFilter {
  if (value === 'low' || value === 'groups' || value === 'ungrouped' || value === 'categories' || value === 'restock') return value;
  return 'all';
}

export function asSuggestions(value: unknown): GroupSuggestion[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is GroupSuggestion => (
    !!row && typeof row === 'object' && typeof (row as GroupSuggestion).id === 'string' && Array.isArray((row as GroupSuggestion).members)
  ));
}

export function asCatalog(value: unknown): Product[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is Product => (
    !!row && typeof row === 'object' && typeof (row as Product).id === 'string' && typeof (row as Product).name === 'string' && typeof (row as Product).unitOfMeasure === 'string'
  ));
}

export function isListedGroup(value: unknown): value is ProductGroup {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<ProductGroup>;
  return typeof row.id === 'string'
    && typeof row.name === 'string'
    && Array.isArray(row.members)
    && typeof row.runningLow === 'boolean';
}

export function groupsForShelf(listed: unknown, items: InventoryItem[]): ProductGroup[] {
  const rows = Array.isArray(listed) ? listed.filter(isListedGroup) : [];
  const byId = new Map(rows.map((group) => [group.id, group]));
  for (const item of items) {
    if (!item.group || byId.has(item.group.id)) continue;
    byId.set(item.group.id, groupFromSummary(item.group));
  }
  return [...byId.values()];
}

/** The right-hand count on a shelf row: "2 cans", or "Out" when nothing is on hand. */
export function shelfQuantity(count: number, unit: string | undefined): string {
  return count <= 0 ? 'Out' : countPhrase(count, unit ?? '');
}

/** Package size and unit that tell similar products apart: "15 oz can". */
export function packageQualifier(product: Pick<MemberPackage, 'netAmount' | 'netUnit' | 'packCount' | 'unitOfMeasure'>): string {
  const size = formatMemberSize(product);
  if (size === '') return '';
  return [size, (product.unitOfMeasure ?? '').trim()].filter((part) => part !== '').join(' ');
}

export function expiryNote(nearExpiryCount: number, expiredCount: number): string {
  const parts: string[] = [];
  if (expiredCount > 0) parts.push(`${expiredCount} expired`);
  if (nearExpiryCount > 0) parts.push(`${nearExpiryCount} near expiry`);
  return parts.join(' · ');
}

// Recorded-date warnings first, then the restock exception, then the identity qualifier.
export function itemNote(input: {
  nearExpiryCount: number;
  expiredCount: number;
  notRestocked: boolean;
  qualifier: string;
}): RowNote {
  const expiry = expiryNote(input.nearExpiryCount, input.expiredCount);
  if (expiry !== '') return { text: expiry, warn: true };
  if (input.notRestocked) return { text: 'Not restocked', warn: false };
  return { text: input.qualifier, warn: false };
}

export function buildShelf(input: ShelfInput): ShelfRow[] {
  const images = imageMap(input.items, input.catalog, input.suggestions);
  const grouped = new Set(input.groups.flatMap((group) => group.members.map((member) => member.productId)));
  const rows: ShelfRow[] = input.groups.map((group) => groupRow(group, input, images));
  for (const item of input.items) {
    if (grouped.has(item.item.productId)) continue;
    const product = mergedProduct(item.item.product, input.catalog.find((row) => row.id === item.item.productId)) ?? item.item.product;
    rows.push({ kind: 'item', id: item.item.id, item, barcodes: catalogBarcodes(input.catalog, item.item.productId), qualifier: packageQualifier(product) });
  }
  rows.sort((a, b) => rowName(a).localeCompare(rowName(b)));
  return rows;
}

export function filterShelf(rows: ShelfRow[], query: string, filter: ShelfFilter): ShelfRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter === 'groups' && row.kind !== 'group') return false;
    if (filter === 'ungrouped' && row.kind !== 'item') return false;
    if (filter === 'low') {
      if (row.kind === 'group' && !row.group.runningLow) return false;
      if (row.kind === 'item' && row.item.instanceCount > 0) return false;
    }
    if (q === '') return true;
    if (row.kind === 'group') {
      if (row.group.name.toLowerCase().includes(q)) return true;
      return row.members.some((member) => member.name.toLowerCase().includes(q) || matchesBarcode(member.barcodes, q));
    }
    const product = row.item.item.product;
    return product.name.toLowerCase().includes(q) || product.category.toLowerCase().includes(q) || matchesBarcode(row.barcodes, q);
  });
}

function catalogBarcodes(catalog: Product[], productId: string): string[] {
  return catalog.find((row) => row.id === productId)?.barcodes ?? [];
}

// A barcode matches by full number or by its trailing digits (at least six), as read off the package.
function matchesBarcode(barcodes: string[] | undefined, q: string): boolean {
  if (!/^\d{6,}$/.test(q)) return false;
  return (barcodes ?? []).some((code) => code.endsWith(q));
}

export interface SuggestedGroup {
  id: string;
  name: string;
  reason: string;
}

// Groups a suggestion already points at, ahead of the rest of the list.
export function suggestedDestinations(
  productId: string,
  suggestions: GroupSuggestion[],
  groups: ProductGroup[],
): SuggestedGroup[] {
  const found: SuggestedGroup[] = [];
  const seen = new Set<string>();
  for (const card of suggestions) {
    if (!card.members.some((member) => member.productId === productId)) continue;
    const reason = `Suggested · ${suggestionReason(card.kind)}`;
    const ids = new Set<string>();
    if (card.existingGroupId) ids.add(card.existingGroupId);
    for (const group of groups) {
      const shares = group.members.some((member) => (
        member.productId !== productId && card.members.some((suggested) => suggested.productId === member.productId)
      ));
      if (shares) ids.add(group.id);
    }
    for (const id of ids) {
      if (seen.has(id)) continue;
      const group = groups.find((item) => item.id === id);
      if (!group) continue;
      seen.add(id);
      found.push({ id, name: group.name, reason });
    }
  }
  return found;
}

function groupRow(group: ProductGroup, input: ShelfInput, images: Map<string, string>): ShelfGroupRow {
  const members = group.members.map((member) => {
    const item = input.items.find((row) => row.item.productId === member.productId);
    const product = mergedProduct(item?.item.product, input.catalog.find((row) => row.id === member.productId));
    const packed = memberPackage(member, product);
    const listed = packed.barcodes && packed.barcodes.length > 0
      ? packed.barcodes
      : barcodesFor(group.id, member.productId, input.items);
    return {
      ...packed,
      barcodes: listed,
      imageUrl: images.get(member.productId),
      itemId: item?.item.id,
      nearExpiryCount: item?.nearExpiryCount ?? 0,
      expiredCount: item?.expiredCount ?? 0,
    };
  });
  const photo = groupPhoto(group, members, images);
  const view = seesawView(group, members, input.householdMonths, null);
  const ounces = onHandOunces(members, view.dimension);
  const goalLabel = group.target && group.target.kind === 'amount' ? goalLabelForWarning(group.target) : '';
  const goalWarning = goalLabel !== '' ? inventoryGroupGoalWarning(group, goalLabel) : null;
  const count = members.reduce((sum, member) => sum + member.onHand, 0);
  const pooled = ounces !== null && ounces > 0;
  return {
    kind: 'group',
    id: group.id,
    group,
    members,
    photoSrc: photo.src,
    photoName: photo.name,
    quantity: pooled ? `${formatAmount(ounces)} ${view.dimension === 'volume' ? 'fl oz' : 'oz'}` : shelfQuantity(count, sharedUnit(members)),
    pooled,
    note: groupNote(group),
    goalWarning,
  };
}

// One concise blocker when the group needs attention; the explanation lives in group details.
function groupNote(group: ProductGroup): RowNote {
  if (!group.ruleConfirmed) return { text: 'Pick a rule', warn: false };
  const target = group.target;
  const blockers = target?.blockers ?? [];
  if (target && target.kind === 'amount' && blockers.length > 0) {
    const [only] = blockers;
    if (target.status === 'size_missing') {
      return { text: blockers.length === 1 && only ? `${only.name} needs a size` : `${blockers.length} products need a size`, warn: false };
    }
    if (target.status === 'units_mismatch') {
      return { text: blockers.length === 1 && only ? `${only.name} is sized differently` : `${blockers.length} products are sized differently`, warn: false };
    }
  }
  const products = group.members.length;
  return { text: `Pooled group · ${products} ${products === 1 ? 'product' : 'products'}`, warn: false };
}

function groupPhoto(
  group: ProductGroup,
  members: ShelfMember[],
  images: Map<string, string>,
): { src?: string; name: string } {
  if (group.rule === 'favorite' && group.pinnedProductId) {
    const pinned = members.find((member) => member.productId === group.pinnedProductId);
    const src = images.get(group.pinnedProductId);
    if (src) return { src, name: pinned?.name ?? group.name };
  }
  const stocked = members.find((member) => member.onHand > 0 && images.has(member.productId));
  const any = stocked ?? members.find((member) => images.has(member.productId));
  if (any) return { src: images.get(any.productId), name: any.name };
  return { name: group.name };
}

function sharedUnit(members: MemberPackage[]): string {
  const units = members.map((member) => (member.unitOfMeasure ?? '').trim());
  const first = units[0] ?? '';
  return units.length > 0 && units.every((value) => value === first) ? first : '';
}

function mergedProduct(
  onHand: ProductSummary | null | undefined,
  listed: Product | undefined,
): Product | undefined {
  if (!onHand && !listed) return undefined;
  return { ...listed, ...onHand } as Product;
}

function barcodesFor(groupId: string, productId: string, items: InventoryItem[]): string[] | undefined {
  for (const item of items) {
    if (item.group?.id !== groupId) continue;
    const found = item.group.members.find((member) => member.productId === productId);
    if (found?.barcodes && found.barcodes.length > 0) return found.barcodes;
  }
  return undefined;
}

function imageMap(items: InventoryItem[], catalog: Product[], suggestions: GroupSuggestion[]): Map<string, string> {
  const images = new Map<string, string>();
  const put = (id: string | undefined, url: string | undefined) => {
    if (id && url) images.set(id, url);
  };
  for (const product of catalog) put(product?.id, product?.imageUrl);
  for (const item of items) put(item.item.productId, item.item.product.imageUrl);
  for (const card of suggestions) {
    if (!Array.isArray(card?.members)) continue;
    for (const member of card.members) put(member.productId, member.imageUrl);
  }
  return images;
}

function rowName(row: ShelfRow): string {
  return row.kind === 'group' ? row.group.name : row.item.item.product.name;
}

function groupFromSummary(summary: InventoryGroup): ProductGroup {
  const emptyBlockers: ProductGroup['amountBlockers'] = [];
  let target: ProductGroup['target'] = null;
  if (summary.windowMonths !== undefined && summary.windowMonths !== null) {
    if (summary.windowMonths === 0) {
      target = { kind: 'dont_restock', value: 0, unit: null, status: 'ok', blockers: [] };
    } else {
      target = { kind: 'months', value: summary.windowMonths, unit: 'months', status: 'ok', blockers: [] };
    }
  } else if (summary.quantity !== undefined && summary.quantity !== null && summary.quantity > 0) {
    const volume = summary.dimension === 'volume';
    target = {
      kind: 'amount',
      value: summary.quantity,
      unit: volume ? 'fl oz' : 'oz',
      status: 'ok',
      blockers: [],
    };
  }
  return {
    id: summary.id,
    name: summary.name,
    rule: summary.rule,
    ruleConfirmed: summary.ruleConfirmed,
    pinnedProductId: summary.pinnedProductId,
    windowMonths: summary.windowMonths,
    quantity: summary.quantity,
    dimension: summary.dimension,
    members: summary.members.map((member) => ({
      productId: member.productId,
      itemId: member.itemId ?? null,
      name: member.name,
      onHand: member.onHand,
      sizeKind: null,
      size: null,
    })),
    runningLow: false,
    target,
    amountAvailable: false,
    amountUnit: null,
    amountBlockers: emptyBlockers,
    defaultKind: 'months',
    defaultMonths: 3,
    version: '',
    usage: null,
  };
}
