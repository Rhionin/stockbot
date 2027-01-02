import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NoteSaleDialog } from './NoteSaleDialog';
import { ShoppingLineRow } from './ShoppingLineRow';
import { ALL_STORES_CHIP, StoreChips } from './StoreChips';
import { AddStoresPrompt } from './AddStoresPrompt';
import { BoughtThisTripSection } from './BoughtThisTripSection';
import { WhereToBuySheet, type WhereToBuySheetProps } from '../stores/WhereToBuySheet';
import { SHOPPING_TIP, SHOPPING_TIP_KEY, emptyStoreChip, sentMeta } from './shoppingCopy';
import { usePaneSequence } from '../inventory/paneContext';
import { useRememberedHostState } from '../inventory/listViewContext';
import { HOUSEHOLD_SWITCH_EVENT } from '../household/liveHints';
import { useSearchParams } from 'react-router-dom';
import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  Collapse,
  Group,
  Loader,
  Menu,
  Form,
  MenuItem,
  NumberInput as SharedNumberInput,
  SearchField,
  Select as SharedSelect,
  Stack,
  Text,
  Title,
} from '@stockbot/ui/primitives';
import {
  addShoppingListItem,
  clearItemDeal,
  fillShoppingCart,
  clearItemTarget,
  dontRestockItem,
  getInventoryList,
  getRestock,
  getShoppingList,
  getShoppingListStatus,
  previewCategoryTarget,
  setCategoryTarget,
  setItemTarget,
  listProviders,
  listStores,
  getGroupStores,
  getProductStores,
  putGroupStores,
  putProductStores,
  markShoppingListItemPurchased,
  moveShoppingListItemBack,
  getShoppingListBought,
  stage1AuthActive,
  removeShoppingListItem,
  swapShoppingLine,
  saveItemDeal,
  setShoppingListAdjustment,
  setGroupTarget,
  listGroups,
  currentAuthSession,
} from '../../api/client';
import type { ProviderListEntry } from '@stockbot/shared/providerList';
import { krogerDisabledOnProviderList, providerListEntries } from '@stockbot/shared/providerList';
import type { InGroupErrorMembers, InventoryItem, ProductGroup, ShoppingListBoughtLine, ShoppingListEntry, ShoppingListStatusResponse } from '@stockbot/shared/types';
import { restockItemIsGrouped } from '../groups/groupedProductGoal';
import { groupTargetForUndo } from '../groups/groupGoalModel';
import { InGroupInlineAlert } from '../groups/InGroupInlineAlert';
import { ApiError } from '../../api/client';
import { eventText } from '../../api/eventPayload';
import type { RestockSnapshot } from '../../restock/types';
import { restockCopy } from '../../restock/copy';
import { StopDialog } from '../restock/StopDialog';
import { actionFailure } from '../restock/actionError';
import { TargetEditor } from '../restock/TargetEditor';
import { showUndo } from '../restock/undo';
import type { RestockPreview, RestockTarget } from '../../restock/types';
import { SWAP_ERROR } from './TripBuyPicker';
import { ZeroForTripStatusBlock } from './ZeroForTripStatusBlock';
import { ZERO_FOR_TRIP_DONT_RESTOCK_ERROR, ZERO_FOR_TRIP_DONT_RESTOCK_UNDO_DETAIL, zeroForTripDisplayName } from '@stockbot/shared/zeroForTripCopy';
import type { RestockNudgeTarget } from '@stockbot/shared/zeroForTripNudge';
import { zeroForTripActorRole } from './zeroForTripActorRole';
import { shoppingListHasRestockRow } from '@stockbot/shared/shoppingRestockGate';
import { useCredentialsRevision } from '../../credentialsRefresh';
import { ProviderPanel } from './ProviderPanel';
import { NeedsAttentionSection } from './NeedsAttentionSection';
import { buildAttentionModel } from './needsAttentionModel';
import { ProvisionButton } from './ProvisionButton';
import { inlineFailure } from '@stockbot/shared/contract';
import {
  krogerCallbackIsError,
  krogerCallbackMessage,
  linkedCartStoreName,
  shoppingKrogerLegacyMessage,
  shoppingRedirectMismatchMessage,
  storeNameCtx,
} from '../household/storeApp/krogerAppMessages';

type WhereToBuyTarget = WhereToBuySheetProps['target'];

// Older servers and test doubles may omit cart, so read it as optional.
const cartStateFor = (status: Partial<ShoppingListStatusResponse> | null, providerId: string) =>
  status?.cart?.[providerId];

const requestErrorMessage = (error: unknown, fallback: string) =>
  inlineFailure(error, fallback) ?? '';

const formGap = { gap: 10 };

export const ShoppingListPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [entries, setEntries] = useState<ShoppingListEntry[]>([]);
  const [bought, setBought] = useState<ShoppingListBoughtLine[]>([]);
  const [movingBack, setMovingBack] = useState<ReadonlySet<string>>(() => new Set());
  const [providers, setProviders] = useState<ProviderListEntry[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [restock, setRestock] = useState<RestockSnapshot | null>(null);
  const [groups, setGroups] = useState<ProductGroup[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [editorId, setEditorId] = useState('');
  const [targetInGroup, setTargetInGroup] = useState<InGroupErrorMembers | null>(null);
  const [preview, setPreview] = useState<RestockPreview | null>(null);
  const [pendingCategory, setPendingCategory] = useState('');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [quantity, setQuantity] = useState<number | string>(1);
  const [addOpen, setAddOpen] = useState(false);
  const [saleOpen, setSaleOpen] = useState(false);
  const [saleItemId, setSaleItemId] = useState('');
  const [tipDismissed, setTipDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(SHOPPING_TIP_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [filling, setFilling] = useState(false);
  const [decisionsOpen, setDecisionsOpen] = useState(false);
  const [error, setError] = useState('');
  const [swapBusyByLine, setSwapBusyByLine] = useState<Record<string, boolean>>({});
  const [swapErrorByLine, setSwapErrorByLine] = useState<Record<string, string>>({});
  const [menuErrorByLine, setMenuErrorByLine] = useState<Record<string, string>>({});
  const [stopBusy, setStopBusy] = useState(false);
  const [stopError, setStopError] = useState('');
  const setMenuError = (rowKey: string, message: string) => {
    setMenuErrorByLine((prev) => {
      const rest = Object.fromEntries(Object.entries(prev).filter(([key]) => key !== rowKey));
      return message === '' ? rest : { ...rest, [rowKey]: message };
    });
  };
  const [krogerNotice, setKrogerNotice] = useState('');
  const [krogerNoticeIsError, setKrogerNoticeIsError] = useState(false);
  const [listStatus, setListStatus] = useState<ShoppingListStatusResponse | null>(null);
  const [notOnListOpen, setNotOnListOpen] = useRememberedHostState<boolean>('shopping:not-on-list', false);
  const [inlineSkipConfirm, setInlineSkipConfirm] = useState<Record<string, boolean>>({});
  const [nudgeLoadingKey, setNudgeLoadingKey] = useState<string | null>(null);
  const [nudgeErrorByRow, setNudgeErrorByRow] = useState<Record<string, string>>({});
  const [offline, setOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [storeCanConnect, setStoreCanConnect] = useState(true);
  const [householdStores, setHouseholdStores] = useState<{ id: string; name: string; linkedProvider: string | null }[]>([]);
  const [chip, setChip] = useState(ALL_STORES_CHIP);
  const [whereToBuy, setWhereToBuy] = useState<WhereToBuyTarget | null>(null);
  const [linkedStoreName, setLinkedStoreName] = useState<string | null>(null);
  const connectNoticeCtx = useMemo(() => storeNameCtx(linkedStoreName), [linkedStoreName]);
  const attentionNamesConnection = useMemo(
    () => buildAttentionModel(listStatus, connectNoticeCtx).hasConnectionProblem,
    [listStatus, connectNoticeCtx],
  );

  useEffect(() => {
    const legacy = searchParams.get('connected');
    if (legacy === 'kroger') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot OAuth return handling
      setKrogerNotice(shoppingKrogerLegacyMessage());
      const next = new URLSearchParams(searchParams);
      next.delete('connected');
      setSearchParams(next, { replace: true });
      return;
    }
    const outcome = searchParams.get('kroger');
    if (outcome === null) return;
    const message = krogerCallbackMessage(outcome, connectNoticeCtx, true);
    if (outcome === 'redirect_mismatch') {
      setKrogerNotice(shoppingRedirectMismatchMessage());
      setKrogerNoticeIsError(true);
    } else if (message !== '') {
      setKrogerNotice(message);
      setKrogerNoticeIsError(krogerCallbackIsError(outcome));
    }
    const next = new URLSearchParams(searchParams);
    next.delete('kroger');
    setSearchParams(next, { replace: true });
    // OAuth return params are read once on landing; clearing them should not re-run this logic.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally omits searchParams after first pass
  }, [connectNoticeCtx]);

  const refreshGeneration = useRef(0);
  const hasLoaded = useRef(false);

  // Newer request wins: a slower, older response is dropped. Returns whether this response was applied.
  const refresh = useCallback(async (): Promise<boolean> => {
    const generation = ++refreshGeneration.current;
    const providerList = await listProviders();
    const providerRows = providerListEntries(providerList);
    const target = providerRows.find((row) => row.credentialsConfigured) ?? providerRows[0];
    const statusPromise = target?.id
      ? getShoppingListStatus(target.id).catch(() => null)
      : Promise.resolve(null);
    const [shoppingEntries, inventoryItems, snapshot, status, storesResult, boughtLines] = await Promise.all([
      getShoppingList(target?.id),
      getInventoryList(),
      getRestock().catch(() => null),
      statusPromise,
      listStores()
        .then((stores) => ({ ok: true as const, stores }))
        .catch(() => ({ ok: false as const })),
      // A failed read keeps the section empty rather than failing the page.
      Promise.resolve().then(getShoppingListBought).catch(() => null),
    ]);
    if (generation !== refreshGeneration.current) return false;
    // A failed stores read is not a member. Keep the last canConnect (the pre-load default is true).
    if (storesResult.ok) {
      setStoreCanConnect(storesResult.stores.canConnect);
      setHouseholdStores(storesResult.stores.stores);
      setLinkedStoreName(linkedCartStoreName(storesResult.stores.stores));
    }
    setProviders(providerList);
    setEntries(shoppingEntries);
    if (Array.isArray(boughtLines)) setBought(boughtLines);
    setInventory(inventoryItems);
    setRestock(snapshot);
    setListStatus(status !== null && typeof status === 'object' && !Array.isArray(status) ? status : null);
    void listGroups()
      .then((data) => {
        if (generation === refreshGeneration.current) setGroups(Array.isArray(data) ? data : []);
      })
      .catch(() => undefined);
    return true;
  }, []);

  useEffect(() => {
    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const loadShoppingList = useCallback(async () => {
    if (!hasLoaded.current) setLoading(true);
    setError('');
    // refresh bumps the generation before its first await, so this is the generation of this load.
    const pending = refresh();
    const generation = refreshGeneration.current;
    try {
      if (await pending) {
        hasLoaded.current = true;
        setLoading(false);
      }
    } catch (requestError) {
      // A newer refresh owns the page state; an older failure must not cover its result.
      if (generation !== refreshGeneration.current) return;
      setError(requestErrorMessage(requestError, 'Unable to load the shopping list.'));
      setLoading(false);
    }
  }, [refresh]);

  useEffect(() => {
    void Promise.resolve().then(loadShoppingList);
  }, [loadShoppingList]);

  useEffect(() => {
    const onItemChanged = () => { void loadShoppingList(); };
    window.addEventListener('stockbot:item-changed', onItemChanged);
    return () => window.removeEventListener('stockbot:item-changed', onItemChanged);
  }, [loadShoppingList]);

  useEffect(() => {
    if (!stage1AuthActive() || typeof EventSource !== 'function') return undefined;
    let source: EventSource | null = null;
    let poll = 0;
    let stopped = false;
    const connect = () => {
      if (stopped) return;
      if (poll !== 0) window.clearInterval(poll);
      poll = 0;
      source?.close();
      try {
        source = new EventSource('/api/events');
      } catch {
        source = null;
        return;
      }
      source.addEventListener('hint', (event) => {
        let hint: { type?: string };
        try {
          hint = JSON.parse(eventText(event)) as { type?: string };
        } catch {
          return;
        }
        if (hint.type !== 'list' && hint.type !== 'rekey') return;
        if (document.visibilityState === 'hidden') return;
        void loadShoppingList();
      });
      source.onerror = () => {
        source?.close();
        source = null;
        if (poll !== 0 || document.visibilityState === 'hidden') return;
        poll = window.setInterval(() => {
          if (document.visibilityState === 'hidden') return;
          void loadShoppingList();
        }, 10_000);
      };
    };
    const onSwitch = () => {
      void loadShoppingList();
      if (stage1AuthActive()) connect();
    };
    connect();
    window.addEventListener(HOUSEHOLD_SWITCH_EVENT, onSwitch);
    return () => {
      stopped = true;
      window.removeEventListener(HOUSEHOLD_SWITCH_EVENT, onSwitch);
      if (poll !== 0) window.clearInterval(poll);
      source?.close();
    };
  }, [loadShoppingList]);

  const credentialsRevision = useCredentialsRevision();
  useEffect(() => {
    if (credentialsRevision === 0) return;
    void Promise.resolve().then(loadShoppingList);
  }, [credentialsRevision, loadShoppingList]);

  const activeProviders = providerListEntries(providers);
  const targetProvider = activeProviders.find((row) => row.credentialsConfigured) ?? activeProviders[0] ?? null;
  const hideOnlineStoreControls = krogerDisabledOnProviderList(providers);

  const changeAdjustment = async (entry: ShoppingListEntry, value: number | string) => {
    if (entry.id === '' || targetProvider === null) return;
    const nextQuantity = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(nextQuantity) || nextQuantity < 0 || nextQuantity > 999) return;
    setError('');
    try {
      await setShoppingListAdjustment(entry.id, entry.provider || targetProvider.id, nextQuantity);
      if (nextQuantity === 0) {
        setInlineSkipConfirm((prev) => ({ ...prev, [entry.id]: true }));
      } else {
        setInlineSkipConfirm((prev) => {
          return Object.fromEntries(Object.entries(prev).filter(([key]) => key !== entry.id));
        });
      }
      await refresh();
    } catch (requestError) {
      setError(requestErrorMessage(requestError, 'Unable to save the quantity adjustment.'));
    }
  };

  const zeroAdjustmentEntryIds = useMemo(
    () => new Set(entries.filter((row) => row.id !== '' && row.adjustment === 0).map((row) => row.id)),
    [entries],
  );
  const zeroForTripOffList = useMemo(
    () => listStatus?.offList.filter((row) => {
      if (row.offListReason !== 'zero_for_trip') return false;
      const entryId = row.zeroForTrip?.entryId;
      return entryId == null || entryId === '' || !zeroAdjustmentEntryIds.has(entryId);
    }) ?? [],
    [listStatus, zeroAdjustmentEntryIds],
  );

  const inlineSkipVisible = useCallback(
    (entry: ShoppingListEntry) => entry.adjustment === 0 || Boolean(inlineSkipConfirm[entry.id]),
    [inlineSkipConfirm],
  );

  const runDontRestockNudge = useCallback(async (line: RestockNudgeTarget, rowKey: string) => {
    if (offline || nudgeLoadingKey !== null) return;
    setNudgeLoadingKey(rowKey);
    setNudgeErrorByRow((prev) => {
      return Object.fromEntries(Object.entries(prev).filter(([key]) => key !== rowKey));
    });
    const groupName = line.groupName?.trim();
    try {
      if (line.groupId != null && line.groupId !== '' && groupName) {
        const group = groups.find((entry) => entry.id === line.groupId);
        const previous = group ? groupTargetForUndo(group) : { clear: true };
        const version = group?.version ?? '';
        await setGroupTarget(line.groupId, version === '' ? { dontRestock: true } : { dontRestock: true, expectedVersion: version });
        showUndo(groupName, ZERO_FOR_TRIP_DONT_RESTOCK_UNDO_DETAIL, () => {
          void setGroupTarget(line.groupId!, previous).then(() => refresh());
        });
      } else if (line.itemId != null && line.itemId !== '') {
        const result = await dontRestockItem(line.itemId);
        showUndo(result.title, result.detail, () => {
          void (result.previous ? setItemTarget(line.itemId!, result.previous) : clearItemTarget(line.itemId!)).then(() => refresh());
        });
      }
      await refresh();
    } catch {
      setNudgeErrorByRow((prev) => ({ ...prev, [rowKey]: ZERO_FOR_TRIP_DONT_RESTOCK_ERROR }));
    } finally {
      setNudgeLoadingKey(null);
    }
  }, [offline, nudgeLoadingKey, refresh, groups]);

  const groupTargets = useMemo(
    () => groups.map((group) => ({ id: group.id, target: group.target })),
    [groups],
  );

  const inventoryByItemId = useMemo(
    () => new Map(inventory.map((inventoryItem) => [inventoryItem.item.id, inventoryItem])),
    [inventory],
  );
  usePaneSequence([
    ...entries.map((entry) => ({ itemId: entry.itemId, name: inventoryByItemId.get(entry.itemId)?.item.product.name ?? '' })),
    ...(notOnListOpen ? zeroForTripOffList.filter((row) => !row.groupId).map((row) => ({ itemId: row.itemId, name: row.name })) : []),
  ], inventory.map((item) => item.item.id), !loading);
  const saleBrands = useMemo(
    () => inventory.map((inventoryItem) => ({
      value: inventoryItem.item.id,
      label: inventoryItem.item.product.name,
    })),
    [inventory],
  );
  const showDecisions = decisionsOpen || entries.length > 0 || zeroForTripOffList.length > 0;
  const manualQuantity = typeof quantity === 'number' ? quantity : Number(quantity);
  const manualQuantityIsValid = quantity !== '' && Number.isInteger(manualQuantity) && manualQuantity >= 1;

  const fillCart = async () => {
    setFilling(true);
    setError('');
    try {
      await fillShoppingCart();
      setDecisionsOpen(true);
      await refresh();
    } catch (requestError) {
      setError(requestErrorMessage(requestError, 'Unable to build the list.'));
    } finally {
      setFilling(false);
    }
  };

  const addManualItem = async () => {
    if (selectedItemId === '' || !manualQuantityIsValid) return;
    setSaving(true);
    setError('');
    try {
      await addShoppingListItem(selectedItemId, manualQuantity);
      setSelectedItemId('');
      setQuantity(1);
      setAddOpen(false);
      await refresh();
    } catch (requestError) {
      setError(requestErrorMessage(requestError, 'Unable to add the shopping list item.'));
    } finally {
      setSaving(false);
    }
  };

  const swapLine = async (entry: ShoppingListEntry, itemId: string) => {
    if (entry.id === '' || itemId === entry.itemId) return;
    const lineId = entry.id;
    setSwapBusyByLine((current) => ({ ...current, [lineId]: true }));
    try {
      const updated = await swapShoppingLine(lineId, itemId);
      setEntries((current) =>
        current.map((row) => (row.id === lineId ? { ...row, ...updated } : row)),
      );
      setSwapErrorByLine((current) => {
        return Object.fromEntries(Object.entries(current).filter(([key]) => key !== lineId));
      });
      try {
        await refresh();
      } catch {
        // The swap succeeded; a refresh failure must not read as a save failure.
      }
    } catch {
      setSwapErrorByLine((current) => ({ ...current, [lineId]: SWAP_ERROR }));
    } finally {
      setSwapBusyByLine((current) => ({ ...current, [lineId]: false }));
    }
  };

  const moveBack = async (line: ShoppingListBoughtLine) => {
    setMovingBack((current) => new Set(current).add(line.id));
    try {
      await moveShoppingListItemBack(line.id);
      setBought((current) => current.filter((l) => l.id !== line.id));
    } catch (e) {
      setError(requestErrorMessage(e, 'Could not move that back to the list.'));
    } finally {
      setMovingBack((current) => {
        const next = new Set(current);
        next.delete(line.id);
        return next;
      });
    }
    await refresh();
  };

  const markBought = async (entry: ShoppingListEntry) => {
    setEntries((current) => current.filter((e) => e.id !== entry.id));
    try {
      await markShoppingListItemPurchased(entry.id);
    } catch (e) {
      setError(requestErrorMessage(e, 'Could not mark that as bought.'));
    }
    await refresh();
  };

  // A group line can swap to another member, so its tag goes on the group, which covers every member.
  const tagForStore = async (entry: ShoppingListEntry, storeId: string) => {
    const groupId = entry.group?.id;
    const productId = inventoryByItemId.get(entry.itemId)?.item.product.id;
    if (groupId === undefined && productId === undefined) return;
    try {
      if (groupId !== undefined) {
        const current = await getGroupStores(groupId);
        await putGroupStores(groupId, [...current.storeIds, storeId]);
      } else if (productId !== undefined) {
        const current = await getProductStores(productId);
        await putProductStores(productId, [...current.storeIds, storeId]);
      }
      await refresh();
    } catch (e) {
      setError(requestErrorMessage(e, 'Could not save where to buy.'));
    }
  };

  const removeEntry = async (entry: ShoppingListEntry) => {
    if (entry.id === '') return;
    setError('');
    try {
      await removeShoppingListItem(entry.id);
      await refresh();
    } catch (requestError) {
      setError(requestErrorMessage(requestError, 'Unable to remove the shopping list item.'));
    }
  };

  const saveSale = async (itemId: string, priceCents: number) => {
    setError('');
    try {
      await saveItemDeal(itemId, priceCents, 'Noted sale');
      await refresh();
    } catch (requestError) {
      setError(requestErrorMessage(requestError, 'Unable to note the sale.'));
    }
  };

  const clearSale = async (itemId: string) => {
    setError('');
    try {
      await clearItemDeal(itemId);
      await refresh();
    } catch (requestError) {
      setError(requestErrorMessage(requestError, 'Unable to clear the sale.'));
    }
  };

  const openSale = (itemId: string) => {
    setSaleItemId(itemId);
    setSaleOpen(true);
  };

  const dismissTip = () => {
    setTipDismissed(true);
    try {
      window.localStorage.setItem(SHOPPING_TIP_KEY, '1');
    } catch {
      // The tip simply shows again next visit.
    }
  };

  const cartState = targetProvider === null ? undefined : cartStateFor(listStatus, targetProvider.id);
  const inCart = (entry: ShoppingListEntry) => entry.sent > 0 && entry.quantity === 0 && entry.adjustment !== 0;
  const hasStores = householdStores.length > 0;
  const activeChip = householdStores.some((st) => st.id === chip) ? chip : ALL_STORES_CHIP;
  const activeStore = householdStores.find((st) => st.id === activeChip);
  const linkedStore = householdStores.find((st) => st.linkedProvider === 'kroger');
  const cartStoreName = linkedStore?.name ?? null;
  const cartControlsHere = linkedStore === undefined || activeStore === undefined || activeStore.id === linkedStore.id;
  // Only a store without a cart is a plain checklist. Send does this job for the cart store, and All mixes stores.
  const checklistChip = activeStore !== undefined && activeStore.id !== linkedStore?.id;
  const untagged = (entry: ShoppingListEntry) => (entry.storeIds ?? []).length === 0;
  const onChip = (entry: ShoppingListEntry) => activeStore === undefined
    ? !(hasStores && untagged(entry))
    : (entry.storeIds ?? []).includes(activeStore.id);
  const chipCounts: Record<string, number> = { [ALL_STORES_CHIP]: entries.length };
  for (const st of householdStores) {
    chipCounts[st.id] = entries.filter((entry) => (entry.storeIds ?? []).includes(st.id)).length;
  }
  const sendEntries = linkedStore === undefined
    ? entries
    : entries.filter((entry) => untagged(entry) || (entry.storeIds ?? []).includes(linkedStore.id));
  const chipEntries = entries.filter(onChip);
  const toSendEntries = chipEntries.filter((entry) => !inCart(entry));
  const inCartEntries = entries.filter(inCart);
  const chipNotes: Record<string, string> = {};
  const noStoreYetAll = hasStores ? entries.filter((entry) => untagged(entry) && !inCart(entry)) : [];

  if (linkedStore !== undefined && noStoreYetAll.length > 0) {
    chipNotes[linkedStore.id] = ` · plus ${noStoreYetAll.length} with no store yet`;
  }

  const needle = searchQuery.trim().toLowerCase();
  const searching = needle !== '';
  const matches = (...names: (string | undefined)[]) => names.some((name) => (name ?? '').toLowerCase().includes(needle));
  const entryMatches = (entry: ShoppingListEntry) => matches(
    inventoryByItemId.get(entry.itemId)?.item.product.name,
    entry.group?.name,
    ...(entry.group?.members.map((member) => member.name) ?? []),
  );
  const shownToSend = searching ? toSendEntries.filter(entryMatches) : toSendEntries;
  const noStoreYetEntries = searching ? noStoreYetAll.filter(entryMatches) : noStoreYetAll;
  const shownInCart = searching ? inCartEntries.filter(entryMatches) : inCartEntries;
  const shownOffList = searching
    ? zeroForTripOffList.filter((row) => matches(
      row.name,
      zeroForTripDisplayName(row.name),
      ...(groups.find((group) => group.id === row.groupId)?.members.map((member) => member.name) ?? []),
    ))
    : zeroForTripOffList;
  const chipBought = bought.filter((line) => activeStore === undefined
    || (line.storeIds ?? []).length === 0
    || (line.storeIds ?? []).includes(activeStore.id));
  const boughtName = (line: ShoppingListBoughtLine) => line.name !== ''
    ? line.name
    : inventoryByItemId.get(line.itemId)?.item.product.name ?? `Item ${line.itemId}`;
  const shownBought = searching ? chipBought.filter((line) => matches(boughtName(line))) : chipBought;
  const noSearchMatches = searching && !loading && shownToSend.length + noStoreYetEntries.length + shownInCart.length + shownOffList.length + shownBought.length === 0
    && entries.length + zeroForTripOffList.length > 0;

  const renderRow = (entry: ShoppingListEntry, sentNote: string) => {
    const inventoryItem = inventoryByItemId.get(entry.itemId);
    const productName = inventoryItem?.item.product.name ?? `Item ${entry.itemId}`;
    const unit = inventoryItem?.item.product.unitOfMeasure ?? 'units';
    const restockRow = restock?.items.find((item) => item.itemId === entry.itemId);
    const groupedLine = Boolean(entry.group) || (restockRow != null && restockItemIsGrouped(restockRow));
    const groupSettingsId = entry.group?.id ?? restockRow?.groupId;
    const category = restockRow?.categories[0];
    const nudgeLine: RestockNudgeTarget = {
      itemId: entry.itemId,
      groupId: entry.group?.id,
      productName,
      groupName: entry.group?.name,
    };
    return (
      <ShoppingLineRow
        key={entry.id === '' || entry.source === 'auto' ? `auto-${entry.itemId}` : entry.id}
        entry={entry}
        productName={productName}
        imageUrl={inventoryItem?.item.product.imageUrl}
        unit={unit}
        restock={restock}
        groups={groupTargets}
        sentNote={sentNote}
        canEditAmount={entry.id !== '' && targetProvider !== null}
        showInlineSkip={inlineSkipVisible(entry)}
        hasRestockRow={restock !== null && shoppingListHasRestockRow({ itemId: entry.itemId }, restock)}
        groupSettingsId={groupedLine ? groupSettingsId : undefined}
        categoryName={category?.name}
        swapBusy={Boolean(swapBusyByLine[entry.id])}
        swapError={swapErrorByLine[entry.id] ?? menuErrorByLine[entry.id]}
        nudge={{
          offline,
          loading: nudgeLoadingKey === entry.id,
          error: nudgeErrorByRow[entry.id] ?? '',
          onDontRestock: () => void runDontRestockNudge(nudgeLine, entry.id),
        }}
        onAdjust={(value) => void changeAdjustment(entry, value)}
        onSwap={(itemId) => void swapLine(entry, itemId)}
        onChangeTarget={() => setEditorId(entry.itemId)}
        onDontRestock={() => {
          if (restockRow == null) return;
          setMenuError(entry.id, '');
          void dontRestockItem(restockRow.itemId).then((result) => {
            showUndo(result.title, result.detail, () => {
              void (result.previous ? setItemTarget(restockRow.itemId, result.previous) : clearItemTarget(restockRow.itemId)).then(() => refresh());
            });
            void refresh();
          }, (requestError: unknown) => {
            setMenuError(entry.id, actionFailure(requestError, "Couldn't stop restocking. Try again."));
          });
        }}
        onDontRestockCategory={() => {
          if (category === undefined) return;
          setMenuError(entry.id, '');
          void previewCategoryTarget(category.id, { kind: 'months', value: 0 }).then((next) => {
            setPendingCategory(category.id);
            setStopError('');
            setPreview(next);
          }, (requestError: unknown) => {
            setMenuError(entry.id, actionFailure(requestError, "Couldn't check what would stop. Try again."));
          });
        }}
        onWhereToBuy={entry.group !== undefined || inventoryItem !== undefined
          ? () => setWhereToBuy(entry.group
            ? { kind: 'group', id: entry.group.id, name: entry.group.name }
            : { kind: 'product', id: inventoryItem?.item.product.id ?? '', name: productName })
          : undefined}
        onNoteSale={() => openSale(entry.itemId)}
        onRemove={() => void removeEntry(entry)}
        storeTags={hasStores ? (entry.storeIds ?? []).map((id) => householdStores.find((st) => st.id === id)?.name ?? '').filter((n) => n !== '') : undefined}
        onBought={checklistChip && entry.id !== '' ? () => void markBought(entry) : undefined}
        hasIt={activeStore !== undefined && untagged(entry)
          ? { label: `${activeStore.name} has it`, onPress: () => void tagForStore(entry, activeStore.id) }
          : undefined}
      />
    );
  };

  const sendBarProps = { cart: cartState };
  const connectPanel = (
    <ProviderPanel
      providers={providers}
      canConnect={storeCanConnect}
      connectNoticeCtx={connectNoticeCtx}
      connectionShownInSection={attentionNamesConnection}
    />
  );

  return (
    <Stack gap="sm" webHook="page-wide">
      <div className="shopping-toolbar" data-testid="shopping-toolbar">
        <Title order={1} size="h3" webHook="shopping-toolbar-title">Shopping list</Title>
        <div className="shopping-toolbar-actions">
          <ActionIcon
            variant="subtle"
            size={44}
            aria-label="Update the list"
            disabled={loading || filling}
            onPress={() => void fillCart()}
          >
            <Text span fz={24} aria-hidden>↻</Text>
          </ActionIcon>
          <Menu
            position="bottom-end"
            target={(props) => (
              <ActionIcon {...props} variant="subtle" size={44} aria-label="List tools">
                <Text span fz={24} aria-hidden>⋮</Text>
              </ActionIcon>
            )}
          >
            <MenuItem onPress={() => void fillCart()}>Update the list</MenuItem>
            <MenuItem onPress={() => openSale('')}>Note a sale…</MenuItem>
            <MenuItem to="/household">Kroger account</MenuItem>
          </Menu>
        </div>
      </div>
      {!loading && entries.length + zeroForTripOffList.length > 0 && (
        <SearchField value={searchQuery} onChange={setSearchQuery} label="Search shopping list" />
      )}
      {!loading && hasStores && (
        <StoreChips stores={householdStores} selected={activeChip} counts={chipCounts} notes={chipNotes} onSelect={setChip} />
      )}
      {!loading && !hasStores && <AddStoresPrompt />}
      {whereToBuy !== null && (
        <WhereToBuySheet
          opened
          target={whereToBuy}
          onClose={() => setWhereToBuy(null)}
          onSaved={() => void refresh()}
        />
      )}
      <ProvisionButton
        provider={targetProvider}
        entries={sendEntries}
        explainEmpty={!loading}
        onFinished={() => void loadShoppingList()}
        canConnect={storeCanConnect}
        connectNoticeCtx={connectNoticeCtx}
        storeName={cartStoreName}
        connectPanel={connectPanel}
        {...sendBarProps}
      >
        {({ bar, notices }) => (
          <>
            {!hideOnlineStoreControls && cartControlsHere && bar}
            {!hideOnlineStoreControls && cartControlsHere && notices}
            <NeedsAttentionSection
              status={listStatus}
              storeCtx={connectNoticeCtx}
              onChanged={() => void loadShoppingList()}
              productIdForItem={(itemId) => inventoryByItemId.get(itemId)?.item.product.id}
            />
            {loading && <Loader aria-label="Loading shopping plan" />}
            {krogerNotice !== '' && (
              <Alert
                color={krogerNoticeIsError ? 'red' : 'teal'}
                variant="light"
                role={krogerNoticeIsError ? 'alert' : 'status'}
              >
                {krogerNotice}
              </Alert>
            )}
            {error !== '' && (
              <Alert color="red" py="xs">
                {error}
              </Alert>
            )}
            {!loading && !tipDismissed && entries.length > 0 && (
              <Alert variant="light" color="blue" role="note">
                <Group justify="space-between" align="center" wrap="nowrap">
                  <Text size="sm">{SHOPPING_TIP}</Text>
                  <Button size="xs" variant="subtle" onPress={dismissTip}>Got it</Button>
                </Group>
              </Alert>
            )}
            <div role="region" aria-label="Shopping plan entries" className="shopping-entries">
            {noSearchMatches && (
              <Group gap="xs" align="center" role="status">
                <Text size="sm" c="dimmed">{`No items match “${searchQuery.trim()}”.`}</Text>
                <Button size="xs" variant="subtle" onPress={() => setSearchQuery('')}>Clear search</Button>
              </Group>
            )}
            {!loading && !showDecisions && error === '' && (
              <Stack gap="xs" align="flex-start" webHook="shopping-empty">
                <Group gap="xs" wrap="wrap">
                  <Button size="xs" variant="light" onPress={() => { setDecisionsOpen(true); setAddOpen(true); }}>
                    Add the first item
                  </Button>
                  <Button size="xs" variant="default" to="/inventory">Go to Inventory</Button>
                </Group>
              </Stack>
            )}
            {!loading && showDecisions && (!searching || shownToSend.length > 0) && (
              <section className="shopping-section" aria-label="To send">
                <Title order={2} size="h5">To send</Title>
                {shownToSend.map((entry) => renderRow(entry, ''))}
                {activeStore !== undefined && !searching && chipCounts[activeStore.id] === 0 && (
                  <Text size="sm" c="dimmed" role="status">{emptyStoreChip(activeStore.name)}</Text>
                )}
                {!addOpen ? (
                  <Button size="xs" variant="subtle" webHook="shopping-add-row" onPress={() => setAddOpen(true)}>
                    Add an item
                  </Button>
                ) : (
                <Form webHook="shopping-add-row" style={formGap} onSubmit={() => void addManualItem()}>
                  
                  <Group align="flex-end" gap="xs" wrap="wrap">
                    <SharedSelect
                      size="xs"
                      label="Pantry item"
                      value={selectedItemId === '' ? null : selectedItemId}
                      onChange={(value) => setSelectedItemId(value ?? '')}
                      placeholder="Choose an item"
                      allowDeselect
                      data={saleBrands}
                    />
                    <SharedNumberInput
                      size="xs"
                      label="Quantity"
                      min={1}
                      step={1}
                      allowDecimal={false}
                      value={quantity}
                      onChange={setQuantity}
                      style={{ width: 100 }}
                    />
                    <Button
                      size="xs"
                      submit
                      loading={saving}
                      disabled={selectedItemId === '' || !manualQuantityIsValid}
                    >
                      Add to shopping list
                    </Button>
                  </Group>
                </Form>
                )}
              </section>
            )}
            {!loading && noStoreYetEntries.length > 0 && (
              <section className="shopping-section" aria-label="No store yet">
                <Title order={2} size="h5">No store yet</Title>
                {noStoreYetEntries.map((entry) => renderRow(entry, ''))}
              </section>
            )}
            {!loading && cartControlsHere && shownInCart.length > 0 && (
              <section className="shopping-section" aria-label={`In your ${cartStoreName ?? 'Kroger'} cart`}>
                <Title order={2} size="h5">{`In your ${cartStoreName ?? 'Kroger'} cart`}</Title>
                {shownInCart.map((entry) => renderRow(entry, sentMeta(entry.sent, cartState?.openSince)))}
              </section>
            )}
            {!loading && (
              <BoughtThisTripSection
                lines={shownBought}
                nameFor={boughtName}
                busyIds={movingBack}
                onMoveBack={(line) => void moveBack(line)}
              />
            )}
            </div>
          </>
        )}
      </ProvisionButton>
      {!loading && shownOffList.length > 0 && (
        <div className="shopping-entries-scroll">
          <section className="shopping-not-on-list" aria-label="Skipped this trip">
            <Button
              variant="subtle"
              webHook="shopping-not-on-list-toggle"
              aria-expanded={notOnListOpen}
              onPress={() => setNotOnListOpen((open) => !open)}
            >
              {`Skipped this trip (${shownOffList.length})`}
            </Button>
              <Collapse expanded={notOnListOpen}>
                <Stack gap="md" webHook="shopping-not-on-list-rows">
                  {shownOffList.map((row) => {
                    const zft = row.zeroForTrip;
                    const actorFields = {
                      actorUserId: zft?.actorUserId,
                      actorDisplayName: zft?.actorDisplayName,
                      setAt: zft?.setAt,
                      groupName: row.groupId ? row.name : undefined,
                      actorRole: zeroForTripActorRole(zft?.actorUserId, currentAuthSession()),
                    };
                    const rowKey = row.id;
                    const itemId = row.itemId ?? '';
                    const lineTitle = zeroForTripDisplayName(row.name);
                    const nudgeLine: RestockNudgeTarget = {
                      itemId: row.itemId,
                      groupId: row.groupId,
                      productName: lineTitle,
                      groupName: row.groupId ? row.name.trim() || undefined : undefined,
                    };
                    const entryId = zft?.entryId ?? '';
                    const providerId = zft?.providerId ?? targetProvider?.id ?? '';
                    return (
                      <article key={rowKey} className="shopping-not-on-list-row shopping-row" data-testid="shopping-not-on-list-row" data-row-key={rowKey}>
                        <ZeroForTripStatusBlock
                          row={row}
                          title={lineTitle}
                          imageUrl={inventoryByItemId.get(itemId)?.item.product.imageUrl}
                          actorFields={actorFields}
                          restock={restock}
                          groups={groupTargets}
                          changeAmount={entryId !== '' && providerId !== '' ? {
                            entryId,
                            defaultQuantity: 0,
                            inputKey: `offlist-${entryId}-${rowKey}`,
                            productName: lineTitle,
                            onBlurSave: (value) => {
                              const provider = targetProvider?.id ?? providerId;
                              void setShoppingListAdjustment(entryId, provider, typeof value === 'number' ? value : Number(value)).then(() => refresh());
                            },
                          } : undefined}
                          nudge={(itemId !== '' || row.groupId) ? {
                            offline,
                            loading: nudgeLoadingKey === rowKey,
                            error: nudgeErrorByRow[rowKey] ?? '',
                            onDontRestock: () => void runDontRestockNudge(nudgeLine, rowKey),
                          } : undefined}
                        />
                      </article>
                    );
                  })}
                </Stack>
              </Collapse>
            </section>
        </div>
      )}
      {restock && restock.notRestocked > 0 && (
        <Text size="sm" c="dimmed">
          {restockCopy.notRestocked(restock.notRestocked)}{' '}
          <Anchor to="/inventory?filter=restock">{restockCopy.review}</Anchor>
        </Text>
      )}
      <NoteSaleDialog
        key={`${saleOpen}-${saleItemId}`}
        opened={saleOpen}
        onClose={() => setSaleOpen(false)}
        brands={saleBrands}
        initialItemId={saleItemId}
        onSave={saveSale}
        onClear={clearSale}
      />
      <TargetEditor
        opened={editorId !== ''}
        sessionId={editorId}
        title="Restock target"
        initial={restock?.items.find((item) => item.itemId === editorId)?.target}
        onClose={() => {
          setEditorId('');
          setTargetInGroup(null);
        }}
        onSave={async (target: RestockTarget) => {
          setTargetInGroup(null);
          try {
            await setItemTarget(editorId, target);
            await refresh();
          } catch (requestError) {
            if (requestError instanceof ApiError && requestError.code === 'in_group' && requestError.inGroup) {
              setTargetInGroup(requestError.inGroup);
              throw requestError;
            }
            throw requestError;
          }
        }}
      />
      {targetInGroup && <InGroupInlineAlert members={targetInGroup} />}
      <StopDialog
        opened={preview !== null}
        preview={preview}
        busy={stopBusy}
        error={stopError}
        onClose={() => { setPreview(null); setPendingCategory(''); setStopError(''); }}
        onConfirm={() => {
          setStopBusy(true);
          setStopError('');
          void setCategoryTarget(pendingCategory, { kind: 'months', value: 0 }).then(() => {
            setPreview(null);
            setPendingCategory('');
            void refresh();
          }, (requestError: unknown) => {
            setStopError(actionFailure(requestError, "Couldn't stop restocking. Try again."));
          }).finally(() => setStopBusy(false));
        }}
      />
    </Stack>
  );
};
