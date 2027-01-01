import type { StoreNameContext } from '@stockbot/shared/krogerAppCopy';
import { attentionGroupHeading, type ConnectionKind } from '@stockbot/shared/listCopy';
import type { NeedsAttention, ShoppingListStatusResponse } from '@stockbot/shared/types';

export interface AttentionRow {
  key: string;
  /** Wire name; empty for a product with no name. */
  name: string;
  storeId: string | null;
  attention: NeedsAttention;
}

export interface AttentionBlock {
  id: string;
  /** `connection`: one heading and one action for every row. `answer`: rows that each carry their own answer buttons. `grouped`: one reason for several rows. */
  kind: 'connection' | 'answer' | 'grouped';
  connection: ConnectionKind | null;
  /** Short reason heading shown with the row count ("No barcode"); empty for a connection block. */
  heading: string;
  rows: AttentionRow[];
  stuck: number;
}

export interface AttentionModel {
  flaggedCount: number;
  blocks: AttentionBlock[];
  hasConnectionProblem: boolean;
}

const connectionKind = (reason: string): ConnectionKind | null => {
  if (reason === 'not_connected') return 'connect';
  if (reason === 'reconnect_required') return 'reconnect';
  return null;
};

/** Connection first, then sends, then everything the planner left off. */
function band(block: AttentionBlock): number {
  if (block.kind === 'connection') return 0;
  const reason = block.rows[0]?.attention.reason;
  if (reason === 'not_planned' || reason === 'probable_miss') return 2;
  return reason === 'send_unsure' || reason === 'send_failed' || reason === 'no_barcode' || reason === 'no_store_match' ? 1 : 2;
}

const byStuckStoreName = (a: AttentionRow, b: AttentionRow) =>
  Number(b.attention.stuck) - Number(a.attention.stuck)
  || (a.storeId ?? '').localeCompare(b.storeId ?? '')
  || a.name.localeCompare(b.name);

export function buildAttentionModel(status: ShoppingListStatusResponse | null, ctx: StoreNameContext): AttentionModel {
  const flagged = new Map<string, AttentionRow>();
  // A row that omits needsAttention (an older server or a partial body) is not flagged; it must never crash the page.
  for (const item of status?.items ?? []) {
    const attention = item.needsAttention as NeedsAttention | null | undefined;
    const key = item.lineKey ?? item.id;
    if (attention != null && !flagged.has(key)) {
      flagged.set(key, { key, name: item.name, storeId: item.storeId ?? null, attention });
    }
  }
  for (const row of status?.offList ?? []) {
    const attention = row.needsAttention as NeedsAttention | null | undefined;
    if (attention != null && !flagged.has(row.id)) {
      flagged.set(row.id, { key: row.id, name: row.name, storeId: row.storeId, attention });
    }
  }

  // The server's group order is its priority order; a flagged row no group lists still shows.
  const ordered: AttentionRow[] = [];
  const seen = new Set<string>();
  const take = (key: string) => {
    const row = flagged.get(key);
    if (row === undefined || seen.has(key)) return;
    seen.add(key);
    ordered.push(row);
  };
  for (const group of status?.attentionGroups ?? []) group.rowKeys.forEach(take);
  for (const key of flagged.keys()) take(key);

  const blocks = new Map<string, AttentionBlock>();
  for (const row of ordered) {
    const { attention } = row;
    const connection = connectionKind(attention.reason);
    const heading = connection === null ? attentionGroupHeading(attention.reason, attention.detail, ctx) : '';
    const answer = attention.fix.code === 'resolve_unknown' && attention.fix.target.entryId !== null;
    // One block per reason: rows that share a heading share a block, answers included.
    const id = connection !== null ? `connection:${connection}` : answer ? `answer:${heading}` : `grouped:${heading}`;
    const block = blocks.get(id) ?? {
      id,
      kind: connection !== null ? 'connection' : answer ? 'answer' : 'grouped',
      connection,
      heading,
      rows: [],
      stuck: 0,
    } satisfies AttentionBlock;
    block.rows.push(row);
    if (attention.stuck) block.stuck += 1;
    blocks.set(id, block);
  }

  const list = [...blocks.values()];
  for (const block of list) block.rows.sort(byStuckStoreName);
  list.sort((a, b) => Number(b.stuck > 0) - Number(a.stuck > 0) || band(a) - band(b));

  return {
    flaggedCount: ordered.length,
    blocks: list,
    hasConnectionProblem: list.some((block) => block.kind === 'connection'),
  };
}
