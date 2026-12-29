import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { eventText } from '../../api/eventPayload';
import { trackEventSource } from '../../telemetry/client';
import { lastKnownStamp, readLastKnown, writeLastKnown } from '../../api/lastKnown';
import { startInventoryTiming, type InventoryTiming } from '../../telemetry/inventoryTiming';
import { Alert, Button, Drawer, Group, SearchField, Stack, Text, Title, UnstyledButton } from '@stockbot/ui/primitives';
import {
  getInventoryList, getRestock, getSupplySettings,
  listGroups, listProducts, listSuggestions, rescanSuggestions, stage1AuthActive,
} from '../../api/client';
import { inlineFailure, offlineBannerActive, subscribeOfflineBanner } from '@stockbot/shared/contract';
import type { GroupSuggestion, InventoryItem, Product, ProductGroup, SupplySettings } from '@stockbot/shared/types';
import { HOUSEHOLD_SWITCH_EVENT } from '../household/liveHints';
import { InboxPage } from '../groups/InboxPage';
import { AddItemSheet } from './AddItemSheet';
import { ServerNoticeBanner } from '../shell/ServerNoticeBanner';
import { ADD_ITEM_BUTTON, addedItemToast } from './noBarcodeCopy';
import { GroupRow } from './GroupRow';
import { GroupSelectBar } from './GroupSelectBar';
import { SelectRestockActions } from './SelectRestockActions';
import { PaneHost } from './PaneHost';
import { usePaneHost, usePaneSequence } from './paneContext';
import { ItemRow } from './ItemRow';
import { useListView } from './listViewContext';
import {
  inventoryScroller,
  neighborIds,
  restorationTarget,
  scrollAfterLoad,
  type ListViewSnapshot,
} from './listViewState';
import { mergeInventoryEvent } from './inventoryUtils';
import {
  asCatalog, asSuggestions, buildShelf, filterShelf, groupsForShelf, parseShelfFilter, type ShelfFilter,
} from './shelf';
import type { RestockItem, RestockSnapshot } from '../../restock/types';
import { showUndo } from '../restock/undo';
import '../restock/restock.css';
import '../groups/groups.css';
import './shelf.css';
import '../history/history.css';
import { CategoryList } from '../restock/CategoryList';

const formatKnownAt = (timestamp: number): string =>
  new Date(timestamp).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

const chips: { id: ShelfFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'groups', label: 'Groups' },
  { id: 'categories', label: 'Categories' },
  { id: 'low', label: 'Running low' },
  { id: 'restock', label: 'Not restocked' },
];

interface SavedInventory {
  items: InventoryItem[];
  settings: SupplySettings | null;
  groups: ProductGroup[];
  suggestions: GroupSuggestion[];
  products: Product[];
  restock: RestockSnapshot | null;
}

const SAVED_NAME = 'inventory';
const UPDATING_TEXT = 'Updating…';

const isSavedInventory = (data: unknown): data is SavedInventory => {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  return Array.isArray(record['items']) && Array.isArray(record['groups'])
    && Array.isArray(record['suggestions']) && Array.isArray(record['products']);
};

export const InventoryPage = () => <PaneHost showPane><InventoryContent /></PaneHost>;

const InventoryContent = () => {
  const navigate = useNavigate();
  const listView = useListView();
  const { state: navState, openItem, registerInventory } = usePaneHost();
  const initialView = listView.peek();
  const pendingSnapshot = useRef<ListViewSnapshot | null>(initialView);
  const restorePending = useRef(initialView !== null);
  const userMoved = useRef(false);
  const [params, setParams] = useSearchParams();
  const filter = parseShelfFilter(params.get('filter'));
  const itemParam = params.get('item');
  const [initialLinkedItem] = useState(navState?.fromList ? null : itemParam);
  const expandedLinkedItem = useRef(false);
  const reviewOpen = itemParam === null && (params.get('review') === '1' || params.get('suggestion') !== null);
  const suggestionId = itemParam === null ? params.get('suggestion') ?? undefined : undefined;
  // Coming back to a saved scroll position keeps the placeholder flow, which
  // restores the position once the real rows exist.
  const [saved] = useState(() => (initialView === null ? readLastKnown(SAVED_NAME, isSavedInventory) : null));
  const savedAtStart = saved !== null;
  const [showingSaved, setShowingSaved] = useState(savedAtStart);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>(saved?.data.items ?? []);
  const [groups, setGroups] = useState<ProductGroup[]>(saved === null ? [] : groupsForShelf(saved.data.groups, saved.data.items));
  const [suggestions, setSuggestions] = useState<GroupSuggestion[]>(saved === null ? [] : asSuggestions(saved.data.suggestions));
  const [catalog, setCatalog] = useState<Product[]>(saved === null ? [] : asCatalog(saved.data.products));
  const [householdMonths, setHouseholdMonths] = useState<number | undefined>(saved?.data.settings?.months);
  const [restock, setRestock] = useState<RestockSnapshot | null>(saved?.data.restock ?? null);
  const [searchQuery, setSearchQuery] = useState(initialView?.search ?? '');
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(initialView?.expandedGroupId ?? null);
  const [placeholderHeight, setPlaceholderHeight] = useState(initialView?.listHeight ?? 0);
  const [loadedAt, setLoadedAt] = useState<number | null>(saved?.savedAt ?? null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [offlineNow, setOfflineNow] = useState(() => offlineBannerActive());
  const [browserOffline, setBrowserOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine);
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [loading, setLoading] = useState(!savedAtStart);
  const [offlineLoad, setOfflineLoad] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [addItemOpen, setAddItemOpen] = useState(false);
  const itemsRef = useRef<InventoryItem[]>([]);
  const rescanned = useRef(false);
  useEffect(() => {
    itemsRef.current = inventoryItems;
  }, [inventoryItems]);

  const timingRef = useRef<InventoryTiming | null>(null);
  const timedFirstLoad = useRef(false);

  const loadSeq = useRef(0);
  const liveSeq = useRef(0);
  const reload = useRef<() => void>(() => undefined);

  const loadInventory = useCallback(async (quiet = false, firstLoad = false) => {
    const requestId = ++loadSeq.current;
    const liveAtStart = liveSeq.current;
    if (!quiet) setLoading(true);
    setError('');
    const timed = !timedFirstLoad.current && (firstLoad || !quiet);
    const timing = timed ? startInventoryTiming(savedAtStart && firstLoad ? 'cached' : 'network') : null;
    if (timing !== null) timedFirstLoad.current = true;
    if (timing !== null && savedAtStart && firstLoad) {
      requestAnimationFrame(() => timing.cachedPainted(itemsRef.current.length));
    }
    const stamp = lastKnownStamp();
    try {
      const request = () => Promise.all([
        getInventoryList(),
        getSupplySettings().catch(() => null),
        listGroups().catch(() => [] as ProductGroup[]),
        listSuggestions().catch(() => [] as GroupSuggestion[]),
        listProducts().catch(() => [] as Product[]),
        getRestock().catch(() => null),
      ]);
      const [items, settings, listed, cards, products, snapshot] = await (timing?.callApis(request) ?? request());
      if (requestId !== loadSeq.current) return;
      timing?.dataArrived();
      timingRef.current = timing;
      writeLastKnown(SAVED_NAME, { items, settings, groups: listed, suggestions: cards, products, restock: snapshot } satisfies SavedInventory, stamp);
      setShowingSaved(false);
      setInventoryItems(items);
      setRestock(snapshot);
      setHouseholdMonths(settings?.months);
      setGroups(groupsForShelf(listed, items));
      setSuggestions(asSuggestions(cards));
      setCatalog(asCatalog(products));
      setOfflineLoad(false);
      setLoadedAt(Date.now());
      if (liveSeq.current !== liveAtStart) reload.current();
    } catch (requestError) {
      timing?.failed();
      if (requestId !== loadSeq.current) return;
      const message = inlineFailure(requestError, 'Unable to load inventory.');
      setOfflineLoad(message === null);
      setError(message ?? '');
    } finally {
      if (!quiet || requestId === loadSeq.current) setLoading(false);
    }
  }, [savedAtStart]);

  useEffect(() => {
    reload.current = () => { void loadInventory(true); };
  }, [loadInventory]);

  useEffect(() => {
    const timing = timingRef.current;
    if (timing === null || loadedAt === null) return undefined;
    const frame = requestAnimationFrame(() => {
      timing.painted(inventoryItems.length);
      timingRef.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [loadedAt, inventoryItems.length]);

  useEffect(() => {
    void Promise.resolve().then(() => loadInventory(savedAtStart, true));
  }, [loadInventory, savedAtStart]);

  useEffect(() => {
    const refresh = () => { void loadInventory(true); };
    window.addEventListener('stockbot:item-changed', refresh);
    return () => window.removeEventListener('stockbot:item-changed', refresh);
  }, [loadInventory]);

  useEffect(() => {
    registerInventory({
      items: inventoryItems, groups, suggestions, restock,
      offline: loadedAt !== null && (offlineLoad || offlineNow || browserOffline),
      knownAt: loadedAt === null ? '' : formatKnownAt(loadedAt), loading, error,
      onHandChange: (itemId, delta) => setInventoryItems((current) => current.map((entry) => (
        entry.item.id === itemId ? { ...entry, instanceCount: Math.max(0, entry.instanceCount + delta) } : entry
      ))),
    });
  }, [registerInventory, inventoryItems, groups, suggestions, restock, loadedAt, offlineLoad, offlineNow, browserOffline, loading, error]);

  useEffect(() => subscribeOfflineBanner(() => setOfflineNow(offlineBannerActive())), []);

  useEffect(() => {
    const update = () => setBrowserOffline(!navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const resetNonceRef = useRef(0);
  const handledReset = useRef(0);
  const [appliedReset, setAppliedReset] = useState(listView.resetNonce);
  if (listView.resetNonce !== appliedReset) {
    setAppliedReset(listView.resetNonce);
    if (listView.resetNonce !== 0) {
      setSearchQuery('');
      setExpandedGroupId(null);
      setSelecting(false);
      setChecked([]);
      setHighlightId(null);
      setPlaceholderHeight(0);
    }
  }

  useEffect(() => {
    if (listView.resetNonce === 0) return undefined;
    resetNonceRef.current = listView.resetNonce;
    restorePending.current = false;
    pendingSnapshot.current = null;
    position.current.scrollTop = 0;
    const pin = () => {
      const scroller = inventoryScroller();
      if (scroller) scroller.scrollTop = 0;
    };
    pin();
    const frame = window.requestAnimationFrame(pin);
    return () => window.cancelAnimationFrame(frame);
  }, [listView.resetNonce]);

  useEffect(() => {
    if (!offlineLoad) return undefined;
    return subscribeOfflineBanner(() => {
      if (!offlineBannerActive()) void loadInventory(true);
    });
  }, [offlineLoad, loadInventory]);

  useEffect(() => {
    let eventSource: EventSource | null = null;
    let poll = 0;
    let stopped = false;
    const connect = () => {
      if (stopped) return;
      if (poll !== 0) window.clearInterval(poll);
      poll = 0;
      eventSource?.close();
      eventSource = new EventSource('/api/events');
      trackEventSource(eventSource);
      eventSource.onopen = () => {
        if (poll !== 0) window.clearInterval(poll);
        poll = 0;
      };
    eventSource.addEventListener('inventory', (message) => {
      const inventoryItem = JSON.parse(eventText(message)) as InventoryItem;
      const current = itemsRef.current;
      const touchesGroup = inventoryItem.group != null || current.some((item) =>
        item.group != null && item.item.productId === inventoryItem.item.productId);
      if (touchesGroup) {
        void loadInventory(true);
        return;
      }
      liveSeq.current += 1;
      setInventoryItems((rows) => mergeInventoryEvent(rows, inventoryItem));
    });
    eventSource.addEventListener('hint', (message) => {
      let hint: { type?: string };
      try {
        hint = JSON.parse(eventText(message)) as { type?: string };
      } catch {
        return;
      }
      if (hint.type !== 'stock' && hint.type !== 'rekey') return;
      if (document.visibilityState === 'hidden') return;
      void loadInventory(true);
    });
    eventSource.onerror = () => {
      if (!stage1AuthActive() || poll !== 0 || document.visibilityState === 'hidden') return;
      poll = window.setInterval(() => {
        if (document.visibilityState === 'hidden') return;
        void loadInventory(true);
      }, 10_000);
    };
    };
    const onSwitch = () => {
      void loadInventory(true);
      if (stage1AuthActive()) connect();
    };
    connect();
    window.addEventListener(HOUSEHOLD_SWITCH_EVENT, onSwitch);
    return () => {
      stopped = true;
      window.removeEventListener(HOUSEHOLD_SWITCH_EVENT, onSwitch);
      if (poll !== 0) window.clearInterval(poll);
      eventSource?.close();
    };
  }, [loadInventory]);

  const rescan = useCallback(async () => {
    setScanning(true);
    setNotice('');
    setError('');
    try {
      const created = await rescanSuggestions();
      if (created.length === 0) setNotice('No new groups found');
      await loadInventory(true);
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to look for groups.') ?? '');
    } finally {
      setScanning(false);
    }
  }, [loadInventory]);

  useEffect(() => {
    if (params.get('rescan') !== '1' || rescanned.current) return;
    rescanned.current = true;
    const next = new URLSearchParams(params);
    next.delete('rescan');
    setParams(next, { replace: true });
    void rescan();
  }, [params, rescan, setParams]);

  const restockByItem = useMemo(() => {
    const map = new Map<string, RestockItem>();
    for (const item of restock?.items ?? []) map.set(item.itemId, item);
    return map;
  }, [restock]);

  const restockByProduct = useMemo(() => {
    const map = new Map<string, RestockItem>();
    for (const item of restock?.items ?? []) map.set(item.productId, item);
    return map;
  }, [restock]);

  const productNames = useMemo(
    () => new Map(catalog.map((product) => [product.id, product.name] as const)),
    [catalog],
  );

  const rows = useMemo(() => {
    const shelfFilter = filter === 'categories' || filter === 'restock' ? 'all' : filter;
    const off = new Set((restock?.items ?? []).filter((item) => item.target.value === 0).map((item) => item.productId));
    const items = filter === 'restock'
      ? inventoryItems.filter((item) => restockByItem.get(item.item.id)?.target.value === 0)
      : inventoryItems;
    const visibleGroups = filter === 'restock'
      ? groups.filter((group) => group.members.some((member) => off.has(member.productId)))
      : groups;
    return filterShelf(buildShelf({
      items,
      groups: visibleGroups,
      suggestions,
      catalog,
      householdMonths,
    }), searchQuery, shelfFilter);
  }, [inventoryItems, groups, suggestions, catalog, householdMonths, searchQuery, filter, restock, restockByItem]);

  const linkedGroup = initialLinkedItem
    ? rows.find((row) => row.kind === 'group' && row.members.some((member) => member.itemId === initialLinkedItem))
    : undefined;
  usePaneSequence(rows.flatMap((row) => row.kind === 'item'
    ? [{ itemId: row.item.item.id, name: row.item.item.product.name }]
    : expandedGroupId === row.id ? row.members.map((member) => ({ itemId: member.itemId, name: member.name })) : []),
  inventoryItems.map((entry) => entry.item.id), !loading && !showingSaved && (itemParam !== initialLinkedItem || !linkedGroup || expandedGroupId === linkedGroup.id));

  useEffect(() => {
    const linked = initialLinkedItem;
    if (loading || showingSaved || expandedLinkedItem.current || !linked || itemParam !== linked) return undefined;
    const group = rows.find((row) => row.kind === 'group' && row.members.some((member) => member.itemId === linked));
    // The shelf rows can still be empty on the render where loading turns false.
    if (rows.length === 0) return undefined;
    expandedLinkedItem.current = true;
    if (!group || group.kind !== 'group') return undefined;
    let frame = 0;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setExpandedGroupId(group.id);
      frame = window.requestAnimationFrame(() => {
        document.getElementById(`shelf-row-${linked}`)?.scrollIntoView({ block: 'nearest' });
      });
    });
    return () => { active = false; window.cancelAnimationFrame(frame); };
  }, [loading, showingSaved, rows, itemParam, initialLinkedItem]);

  const setFilter = (next: ShelfFilter) => {
    const updated = new URLSearchParams(params);
    if (next === 'all') updated.delete('filter');
    else updated.set('filter', next);
    setParams(updated, { replace: true });
  };

  const closeReview = () => {
    const updated = new URLSearchParams(params);
    updated.delete('review');
    updated.delete('suggestion');
    setParams(updated, { replace: true });
  };

  const openReview = () => {
    const updated = new URLSearchParams(params);
    updated.delete('item');
    updated.delete('suggestion');
    updated.set('review', '1');
    setParams(updated, { replace: true });
  };

  const toggleChecked = (productId: string, next: boolean) => {
    setChecked((current) => next ? [...new Set([...current, productId])] : current.filter((id) => id !== productId));
  };

  const startSelecting = (productId?: string) => {
    setSelecting(true);
    if (productId) toggleChecked(productId, true);
  };


  const childOverlay = itemParam !== null ? navState?.overlay ?? null : null;
  const lastItemRef = useRef<string | null>(initialView?.lastItemId ?? null);
  const itemWas = useRef<string | null>(itemParam);
  const savedLoadFailed = offlineLoad || error !== '';
  const empty = !loading && !offlineLoad && error === '' && inventoryItems.length === 0 && groups.length === 0;

  const live = useRef({
    search: searchQuery,
    filter,
    expandedGroupId,
    rowIds: [] as string[],
  });
  useEffect(() => {
    live.current = {
      search: searchQuery,
      filter,
      expandedGroupId,
      rowIds: rows.map((row) => row.id),
    };
  });

  useEffect(() => {
    if (!highlightId) return undefined;
    const timer = window.setTimeout(() => setHighlightId(null), 1500);
    return () => window.clearTimeout(timer);
  }, [highlightId]);

  useEffect(() => {
    if (!itemParam) return;
    lastItemRef.current = itemParam;
  }, [itemParam]);

  useEffect(() => {
    const previous = itemWas.current;
    itemWas.current = itemParam;
    const fromReset = resetNonceRef.current !== 0 && resetNonceRef.current !== handledReset.current;
    if (fromReset) handledReset.current = resetNonceRef.current;
    if (previous && !itemParam && !childOverlay) {
      if (fromReset) {
        document.getElementById('inventory-heading')?.focus({ preventScroll: true });
        return;
      }
      setHighlightId(previous);
      const opener = document.getElementById(`shelf-open-${previous}`);
      if (opener) opener.focus({ preventScroll: true });
      else document.getElementById('inventory-heading')?.focus({ preventScroll: true });
    }
  }, [itemParam, childOverlay, listView.resetNonce]);

  const saveView = useRef(listView.save);
  const position = useRef({ scrollTop: initialView?.scrollTop ?? 0, listHeight: initialView?.listHeight ?? 0, itemOffset: initialView?.itemOffset ?? 0 });
  useEffect(() => {
    saveView.current = listView.save;
  });
  useEffect(() => {
    let frame = 0;
    const remember = () => {
      const scroller = inventoryScroller();
      const list = document.querySelector('.shelf-list');
      if (scroller && list) {
        position.current.scrollTop = scroller.scrollTop;
        position.current.listHeight = list.getBoundingClientRect().height;
        const id = lastItemRef.current;
        const row = id ? document.getElementById(`shelf-row-${id}`) : null;
        if (row) position.current.itemOffset = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      }
      frame = window.requestAnimationFrame(remember);
    };
    frame = window.requestAnimationFrame(remember);
    return () => window.cancelAnimationFrame(frame);
  }, []);
  useEffect(() => () => {
    if (restorePending.current) return;
    const current = live.current;
    const lastItemId = lastItemRef.current;
    const neighbors = neighborIds(current.rowIds, lastItemId);
    saveView.current({
      scrollTop: position.current.scrollTop,
      listHeight: position.current.listHeight,
      search: current.search,
      filter: current.filter === 'all' ? '' : current.filter,
      expandedGroupId: current.expandedGroupId,
      lastItemId,
      before: neighbors.before,
      after: neighbors.after,
      itemOffset: position.current.itemOffset,
      savedAt: Date.now(),
    });
  }, []);

  useLayoutEffect(() => {
    if (!loading || !restorePending.current || userMoved.current) return;
    const saved = pendingSnapshot.current;
    const scroller = inventoryScroller();
    if (saved && scroller) scroller.scrollTop = saved.scrollTop;
  });

  useEffect(() => {
    if (!loading || !restorePending.current) return undefined;
    const scroller = inventoryScroller();
    if (!scroller) return undefined;
    const mark = () => {
      userMoved.current = true;
    };
    const onKey = (event: KeyboardEvent) => {
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) mark();
    };
    scroller.addEventListener('wheel', mark, { passive: true });
    scroller.addEventListener('touchmove', mark, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      scroller.removeEventListener('wheel', mark);
      scroller.removeEventListener('touchmove', mark);
      window.removeEventListener('keydown', onKey);
    };
  }, [loading]);

  useLayoutEffect(() => {
    if (loading || !restorePending.current) return;
    if (error !== '' || offlineLoad) return;
    const saved = pendingSnapshot.current;
    restorePending.current = false;
    if (!saved) return;
    const scroller = inventoryScroller();
    const target = restorationTarget(rows.map((row) => row.id), saved.lastItemId, saved.before, saved.after);
    if (scroller) {
      const row = target.id ? document.getElementById(`shelf-row-${target.id}`) : null;
      const targetTop = row
        ? row.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
        : null;
      scroller.scrollTop = scrollAfterLoad({
        userMoved: userMoved.current,
        currentScrollTop: scroller.scrollTop,
        targetTop,
        itemOffset: saved.itemOffset,
        savedScrollTop: saved.scrollTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
      });
    }
    if (!userMoved.current && target.highlight && target.id) {
      setHighlightId(target.id);
      document.getElementById(`shelf-open-${target.id}`)?.focus();
    }
    pendingSnapshot.current = null;
    listView.consume();
  }, [loading, error, offlineLoad, rows, listView]);

  return (
    <Stack gap="sm" webHook="page-wide bin-page shelf-page">
      <Group webHook="page-cluster" justify="space-between" align="center" wrap="nowrap">
        <Title id="inventory-heading" order={1} size="h3" focusable>Inventory</Title>
        <Button size="xs" variant="default" disabled={showingSaved} onPress={() => setAddItemOpen(true)}>
          {ADD_ITEM_BUTTON}
        </Button>
      </Group>
      <Group webHook="page-cluster" gap="xs" align="flex-end" wrap="nowrap">
        <SearchField
          label="Search products or groups"
          placeholder="Search products or groups"
          value={searchQuery}
          onChange={setSearchQuery}
          style={{ flex: 1 }}
        />
        <Button size="xs" variant="default" webHook="shelf-select" disabled={showingSaved} onPress={() => {
          if (selecting) {
            setSelecting(false);
            setChecked([]);
            return;
          }
          startSelecting();
        }}
        >
          {selecting ? 'Done' : 'Select'}
        </Button>
      </Group>
      <div className="shelf-filters" role="group" aria-label="Filter inventory">
        {chips.map((chip) => (
          <UnstyledButton
            key={chip.id}
            webHook="bin-chip"
            aria-pressed={filter === chip.id}
            onPress={() => setFilter(chip.id)}
          >
            <Text span>
              {`${chip.label}${chip.id === 'restock' && restock && restock.notRestocked > 0 ? ` ${restock.notRestocked}` : ''}`}
            </Text>
          </UnstyledButton>
        ))}
        {suggestions.length > 0 && (
          <UnstyledButton webHook="bin-chip" aria-pressed={reviewOpen} onPress={openReview}>
            <Text span>{`Review groups · ${suggestions.length}`}</Text>
          </UnstyledButton>
        )}
      </div>
      {filter === 'groups' && (
        <Button size="sm" variant="default" webHook="suggestion-rescan" loading={scanning} onPress={() => void rescan()}>
          Look for more groups
        </Button>
      )}
      {showingSaved && !savedLoadFailed && <ServerNoticeBanner text={UPDATING_TEXT} inset />}
      {showingSaved && savedLoadFailed && loadedAt !== null && (
        <Text c="dimmed">{`Couldn't refresh. Showing what we knew at ${formatKnownAt(loadedAt)}.`}</Text>
      )}
      {notice !== '' && <p className="shelf-notice">{notice}</p>}
      <div role="status" aria-live="polite" className="shelf-sr">{loading ? 'Loading inventory' : ''}</div>
      {!loading && error !== '' && <Alert color="red" py="xs">{error}</Alert>}
      {empty && (
        <Stack gap="xs" align="flex-start" webHook="inventory-empty">
          <Text c="dimmed">Your inventory is empty.</Text>
          <Group gap="xs" wrap="wrap">
            <Button size="xs" variant="light" disabled={showingSaved} onPress={() => setAddItemOpen(true)}>
              {ADD_ITEM_BUTTON}
            </Button>
            <Button size="xs" variant="default" to="/?camera=1">Scan with camera</Button>
          </Group>
        </Stack>
      )}
      {!loading && !offlineLoad && error === '' && !empty && rows.length === 0 && filter !== 'categories' && (
        <Stack gap="xs" align="flex-start">
          <Text c="dimmed">No products or groups match.</Text>
          {searchQuery.trim() !== '' && <Text c="dimmed" size="sm">Search looks at names, categories, and barcodes.</Text>}
          {searchQuery.trim() !== '' && <Button size="xs" variant="default" onPress={() => setSearchQuery('')}>Clear search</Button>}
        </Stack>
      )}
      {!loading && filter === 'categories' && restock && (
        <CategoryList categories={restock.categories} onOpen={(id) => navigate(`/inventory/categories/${id}`)} />
      )}
      {(loading && error === '' && !offlineLoad) || (filter !== 'categories' && rows.length > 0) ? (
        <div className="shelf-list" role="region" aria-busy={loading} aria-label="Inventory">
          {loading && error === '' && !offlineLoad && (
            <div
              className="shelf-placeholder"
              data-testid="shelf-placeholder"
              aria-hidden="true"
              style={placeholderHeight > 0 ? { height: `${placeholderHeight}px` } : undefined}
            />
          )}
          {!loading && filter !== 'categories' && rows.map((row) => {
            if (row.kind === 'group') {
              return (
                <GroupRow
                  key={row.id}
                  row={row}
                  expanded={expandedGroupId === row.id}
                  onToggle={() => setExpandedGroupId((current) => current === row.id ? null : row.id)}
                  onOpenMember={(member) => {
                    if (member.itemId) openItem(member.itemId);
                  }}
                  highlightedItemId={itemParam ?? highlightId}
                />
              );
            }
            const inventoryItem = row.item;
            return (
              <ItemRow
                key={row.id}
                inventoryItem={inventoryItem}
                qualifier={row.qualifier}
                onOpen={() => openItem(inventoryItem.item.id)}
                notRestocked={restockByItem.get(inventoryItem.item.id)?.target.value === 0}
                selecting={selecting}
                checked={checked.includes(inventoryItem.item.productId)}
                onChecked={(next) => toggleChecked(inventoryItem.item.productId, next)}
                onLongPress={showingSaved ? undefined : () => startSelecting(inventoryItem.item.productId)}
                highlighted={(itemParam ?? highlightId) === inventoryItem.item.id}
              />
            );
          })}
        </div>
      ) : null}
      {selecting && checked.length > 0 && (
        <SelectRestockActions
          productIds={checked}
          restockByProduct={restockByProduct}
          productNames={productNames}
          onDone={() => {
            setSelecting(false);
            setChecked([]);
            void loadInventory(true);
          }}
          onChanged={() => void loadInventory(true)}
        />
      )}
      {selecting && checked.length > 0 && (
        <GroupSelectBar
          productIds={checked}
          groups={groups}
          onDone={() => {
            setSelecting(false);
            setChecked([]);
            void loadInventory(true);
          }}
        />
      )}
      <AddItemSheet
        opened={addItemOpen}
        mode="inventory"
        onClose={() => setAddItemOpen(false)}
        onCreated={(result) => {
          showUndo({ detail: addedItemToast(result.name) });
          void loadInventory(true);
        }}
      />
      <Drawer opened={reviewOpen} onClose={closeReview} position="right" size="md" title="Suggestions" webHook="bin-page">
        <InboxPage embedded focusId={suggestionId} />
      </Drawer>
    </Stack>
  );
};
