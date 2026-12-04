import type {
  GroupGoalBlocker,
  InGroupErrorMembers,
  TargetConflictMember,
} from '@stockbot/shared/types';

export interface ParsedApiErrorBody {
  field: string;
  blockers: GroupGoalBlocker[];
  amountAvailable?: boolean;
  amountUnit?: 'oz' | 'fl oz' | null;
  conflictMembers: TargetConflictMember[];
  inGroup?: InGroupErrorMembers;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readBlockers(body: Record<string, unknown>): GroupGoalBlocker[] {
  const { blockers: rows } = body;
  if (!Array.isArray(rows)) return [];
  const blockers: GroupGoalBlocker[] = [];
  for (const row of rows as unknown[]) {
    if (!isRecord(row)) continue;
    const { productId: rawId, name: rawName, reason: rawReason, sizeKind: rawSizeKind } = row;
    const productId = typeof rawId === 'string' ? rawId : '';
    const name = typeof rawName === 'string' ? rawName : '';
    const reason = rawReason === 'size_missing' || rawReason === 'units_mismatch' ? rawReason : null;
    if (productId === '' || name === '' || reason === null) continue;
    const sizeKind = rawSizeKind === 'weight' || rawSizeKind === 'volume' ? rawSizeKind : null;
    blockers.push({ productId, name, reason, sizeKind });
  }
  return blockers;
}

function readConflictMembers(value: unknown): TargetConflictMember[] {
  if (!Array.isArray(value)) return [];
  const members: TargetConflictMember[] = [];
  for (const row of value) {
    if (!isRecord(row)) continue;
    const { productId: rawId, name: rawName, windowMonths, quantity, amount, dimension } = row;
    const productId = typeof rawId === 'string' ? rawId : '';
    const name = typeof rawName === 'string' ? rawName : '';
    if (productId === '' || name === '') continue;
    members.push({
      productId,
      name,
      windowMonths: typeof windowMonths === 'number' ? windowMonths : undefined,
      quantity: typeof quantity === 'number' ? quantity : undefined,
      amount: typeof amount === 'number' ? amount : undefined,
      dimension: dimension === 'mass' || dimension === 'volume' ? dimension : undefined,
    });
  }
  return members;
}

function readInGroup(value: unknown): InGroupErrorMembers | undefined {
  if (!isRecord(value)) return undefined;
  const { groupId: rawId, groupName: rawName } = value;
  const groupId = typeof rawId === 'string' ? rawId : '';
  const groupName = typeof rawName === 'string' ? rawName : '';
  if (groupId === '') return undefined;
  return { groupId, groupName };
}

/** Parses #771 top-level error envelope fields (§6.2 / §8.3). */
export function parseApiErrorBody(body: unknown, code: string): ParsedApiErrorBody {
  const base: ParsedApiErrorBody = {
    field: '',
    blockers: [],
    conflictMembers: [],
  };
  if (!isRecord(body)) return base;

  const { field, amountAvailable, amountUnit, members } = body;
  base.field = typeof field === 'string' ? field : '';
  base.blockers = readBlockers(body);
  if (typeof amountAvailable === 'boolean') base.amountAvailable = amountAvailable;
  if (amountUnit === 'oz' || amountUnit === 'fl oz') base.amountUnit = amountUnit;
  else if (amountUnit === null) base.amountUnit = null;

  if (code === 'in_group') {
    base.inGroup = readInGroup(members);
    return base;
  }

  base.conflictMembers = readConflictMembers(members);
  return base;
}