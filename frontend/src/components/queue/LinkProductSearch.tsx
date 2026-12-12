import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Combobox } from '@stockbot/ui/primitives';
import type { InventoryItem } from '@stockbot/shared/types';
import { getInventoryList } from '../../api/client';
import { useResource } from '../../utils/useResource';
import { filterInventoryForScanLinkSearch } from './scanLinkInventoryFilter';

const NO_ITEMS: InventoryItem[] = [];

export const LinkProductSearch = ({
  busy,
  reloadKey,
  excludeProductId,
  userId,
  onPick,
}: {
  busy: boolean;
  reloadKey: number;
  excludeProductId: string;
  userId?: string;
  onPick: (productId: string, name: string) => void;
}) => {
  const searchId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');

  // The queue and the card both clip. Measure the open side of the queue and
  // pin the list there; floating-ui's first pass can lock it into the gap.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    let clipTop = 0;
    let clipBottom = window.innerHeight;
    let node = root.parentElement;
    while (node) {
      const overflowY = getComputedStyle(node).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        const bounds = node.getBoundingClientRect();
        clipTop = bounds.top;
        clipBottom = bounds.bottom;
        break;
      }
      node = node.parentElement;
    }
    const below = clipBottom - rect.bottom;
    const above = rect.top - clipTop;
    const up = above > below;
    const room = Math.max(0, Math.floor((up ? above : below) - 8));
    root.dataset['openUp'] = up ? 'true' : 'false';
    root.style.setProperty('--scan-link-search-max-height', `${room}px`);
  });

  const loadItems = useCallback(() => getInventoryList(undefined, userId), [userId]);
  const inventory = useResource(loadItems, reloadKey);
  const items = inventory.error === undefined ? inventory.data ?? NO_ITEMS : NO_ITEMS;

  const matches = useMemo(
    () => filterInventoryForScanLinkSearch(items, query, excludeProductId),
    [excludeProductId, items, query],
  );

  return (
    <div className="scan-link-search" ref={rootRef}>
      <Combobox
        id={searchId}
        size="xs"
        label="Search products"
        placeholder="Type a product name or category"
        value={query}
        onChangeText={setQuery}
        disabled={busy}
        options={matches.map((row) => ({ value: row.item.productId, label: row.item.product.name }))}
        emptyMessage="No matching products."
        onOptionSubmit={(productId) => {
          const name = matches.find((row) => row.item.productId === productId)?.item.product.name ?? '';
          onPick(productId, name);
        }}
      />
    </div>
  );
};
