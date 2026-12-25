import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { trackEventSource } from '../../telemetry/client';
import { Alert, Badge, Button, Checkbox, Group, Loader, showToast, Stack, Tabs, Text, Title } from '@stockbot/ui/primitives';
import { readLastKnownPref, writeLastKnownPref } from '../../api/lastKnown';
import { createScanEntry, getInventoryList, getScannerConfig, getSupplySettings, listDevices, listScanEntries, setScannerMode, stage1AuthActive } from '../../api/client';
import { FirstRunChecklist } from './FirstRunChecklist';
import { OpeningBanner } from '../inventory/OpeningBanner';
import { usePaneSequence } from '../inventory/paneContext';
import { eventText } from '../../api/eventPayload';
import { clearOfflineNotice } from './offlineNotice';
import { inlineFailure, batchCardCommitNotice, batchFailureBannerText, batchFailureNotices, CODE_NONE_ON_HAND, confirmSkipsNothingOnHand, DEFAULT_SCAN_USER_ID, failuresAfterConfirm, formatPartialRemoval, offlineBannerActive, scanReportsNothingOnHand, skippedNothingOnHandBanner, subscribeOfflineBanner, type BatchCommitResponse, type BatchFailureNotice, type ScanListEntry } from '@stockbot/shared/contract';
import type { InventoryItem, ProcessingFailure, ProcessingNotice, ScannerConfig } from '@stockbot/shared/types';
import { mergeInventoryEvent } from '../inventory/inventoryUtils';
import { HOUSEHOLD_SWITCH_EVENT } from '../household/liveHints';
import { ServerNoticeBanner } from '../shell/ServerNoticeBanner';
import { BarcodeInputField } from '../scanner/BarcodeInputField';
import { focusBarcodeScanner } from '../scanner/focusBarcodeScanner';
import { useHouseholdSession } from '../auth/householdSession';
import { CameraScanner } from '../scanner/CameraScanner';
import { BatchReviewPanel } from './BatchReviewPanel';
import { ProcessingScanCard } from './ProcessingScanCard';
import { QrScanCard } from './QrScanCard';
import { ScanEntryCard } from './ScanEntryCard';
import { ScanSessionCard } from './ScanSessionCard';
import { FIND_ITEM_BUTTON } from '../inventory/noBarcodeCopy';
import { SCAN_ALERT_OPEN, takeScanAlertDirection, type ScanAlertOpenDetail } from './browserScanAlert';
import { FindItemSheet } from './FindItemSheet';
import { addProcessingNotice, entryMatchesView, formatReviewCount, getEntriesForView, groupScansIntoBatches, isBatchEligible, mergeScanEvent, pruneSelection, removeProcessingNotice, settleProcessingNotice, sortScansNewestFirst, toggleSelectAll } from './queueUtils';
import { scannerModeFromEventData } from './scannerModeEvent';

interface NothingPin {
  onHand: number | null;
  observed: boolean;
}

// A reload that still reports the same count keeps the pin. A different count
// means the shelf moved, so the card can leave the amber state on its own.
const reconcilePins = (
  current: Map<string, NothingPin>,
  items: InventoryItem[],
  listed: ScanListEntry[],
): Map<string, NothingPin> => {
  if (current.size === 0) return current;
  const counts = new Map(items.map((item) => [item.item.productId, item.instanceCount]));
  let changed = false;
  const next = new Map(current);
  for (const [id, pin] of current) {
    const entry = listed.find((row) => row.id === id);
    if (entry === undefined || entry.productId === null || entry.status !== 'pending') {
      next.delete(id);
      changed = true;
      continue;
    }
    const onHand = counts.has(entry.productId) ? (counts.get(entry.productId) ?? null) : null;
    if (!pin.observed) {
      next.set(id, { onHand, observed: true });
      changed = true;
      continue;
    }
    if (pin.onHand !== onHand) {
      next.delete(id);
      changed = true;
    }
  }
  return changed ? next : current;
};

const queueColumn = { display: 'flex', flexDirection: 'column', gap: 8 } as const;

const PairingDialog = lazy(() => import('../household/PairingDialog').then((m) => ({ default: m.PairingDialog })));

export type QueueView = 'stock_in' | 'stock_out';

const MODE_PREF = 'scan-mode';

function readSavedMode(): QueueView | null {
  const saved = readLastKnownPref(MODE_PREF);
  return saved === 'stock_in' || saved === 'stock_out' ? saved : null;
}

export interface ScanQueuePageProps {
  userId?: string;
}

export const ScanQueuePage = ({ userId = DEFAULT_SCAN_USER_ID }: ScanQueuePageProps) => {
  const [entries, setEntries] = useState<ScanListEntry[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [inventoryReady, setInventoryReady] = useState(false);
  const [pinnedNone, setPinnedNone] = useState<Map<string, NothingPin>>(() => new Map());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [savedMode] = useState(readSavedMode);
  const [scannerMode, setScannerModeState] = useState<QueueView>(savedMode ?? 'stock_in');
  const [modeKnown, setModeKnown] = useState(savedMode !== null);
  const [scannerConfig, setScannerConfig] = useState<ScannerConfig | null>(null);
  const [scannerConnected, setScannerConnected] = useState<boolean | null>(null);
  const [processing, setProcessing] = useState<ProcessingNotice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [queueLoaded, setQueueLoaded] = useState(false);
  const [failureById, setFailureById] = useState<Map<string, BatchFailureNotice>>(new Map());
  const [confirmedCount, setConfirmedCount] = useState(0);
  const [partialLine, setPartialLine] = useState<string | null>(null);
  const [batchTakenOut, setBatchTakenOut] = useState(0);
  const [scanError, setScanError] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraRequest, setCameraRequest] = useState(() => (new URLSearchParams(window.location.search).get('camera') === '1' ? 1 : 0));
  const [pairingOpen, setPairingOpen] = useState(false);
  const [everPaired, setEverPaired] = useState(true);
  const { auth } = useHouseholdSession();
  const householdName = auth?.households.find((row) => row.id === auth.activeHouseholdId)?.name ?? 'this household';
  const [capturedBarcode, setCapturedBarcode] = useState('');
  const [sessionExpansion, setSessionExpansion] = useState<Record<string, boolean>>({});
  const captureHighlightTimer = useRef(0);
  // The id-set key changes when one scan commits and would remount the cards
  // that are still open. Each scan keeps the key it first joined.
  const [sessionTokens, setSessionTokens] = useState<Map<string, string>>(() => new Map());
  const scannerModeRef = useRef<QueueView>(savedMode ?? 'stock_in');
  const modeKnownRef = useRef(savedMode !== null);
  const entriesRef = useRef(entries);
  const inventoryReadyRef = useRef(false);
  const onHandRef = useRef<Map<string, number>>(new Map());
  const releasePinsRef = useRef<(productIds: ReadonlySet<string>) => void>(() => {});
  // Bumped when this page or an event stream sets the mode, so a config
  // response that started earlier cannot put the previous direction back.
  const modeEpoch = useRef(0);
  // A newer list wins. A live update that arrives while a list is in flight
  // is folded into that list, so the other rows are not thrown away.
  const inventoryEpoch = useRef(0);
  const scanEpoch = useRef(0);
  const scanLive = useRef<ScanListEntry[]>([]);
  const inventoryLive = useRef<InventoryItem[]>([]);
  const [cuedNothing, setCuedNothing] = useState<ReadonlySet<string>>(() => new Set());
  const [findItemOpen, setFindItemOpen] = useState(false);
  const [findItemSession, setFindItemSession] = useState(0);

  // The selected tab is the scan direction. A refresh that reports the same
  // direction leaves the queue the user is reviewing in place.
  const confirmMode = useCallback((mode: QueueView) => {
    modeKnownRef.current = true;
    setModeKnown(true);
    writeLastKnownPref(MODE_PREF, mode);
  }, []);

  const acceptRemoteMode = useCallback((mode: QueueView) => {
    if (mode !== 'stock_in' && mode !== 'stock_out') return;
    const changed = scannerModeRef.current !== mode;
    scannerModeRef.current = mode;
    setScannerModeState(mode);
    confirmMode(mode);
    if (changed) {
      setSelectedIds([]);
      setPartialLine(null);
      setBatchTakenOut(0);
    }
  }, [confirmMode]);

  const holdLocalMode = useCallback((mode: QueueView) => {
    modeEpoch.current += 1;
    scannerModeRef.current = mode;
    setScannerModeState(mode);
    confirmMode(mode);
    setPartialLine(null);
    setBatchTakenOut(0);
  }, [confirmMode]);

  const stockInCount = useMemo(() => getEntriesForView(entries, 'stock_in').length, [entries]);
  const stockOutCount = useMemo(() => getEntriesForView(entries, 'stock_out').length, [entries]);

  const viewEntries = useMemo(() => getEntriesForView(entries, scannerMode), [entries, scannerMode]);
  const qrEntries = useMemo(() => viewEntries.filter((entry) => entry.status === 'qr'), [viewEntries]);
  const sessionEntries = useMemo(() => viewEntries.filter((entry) => entry.status !== 'qr'), [viewEntries]);
  const batches = useMemo(() => groupScansIntoBatches(sessionEntries), [sessionEntries]);
  const sessionKeys = batches.map((batch) => {
    const joined = batch.map((entry) => entry.id).sort().join('|');
    const known = batch
      .map((entry) => sessionTokens.get(entry.id))
      .find((token) => token !== undefined);
    return known ?? joined;
  });
  const missingTokens = batches.flatMap((batch, index) => {
    const key = sessionKeys[index] ?? '';
    return batch
      .filter((entry) => sessionTokens.get(entry.id) !== key)
      .map((entry) => [entry.id, key] as const);
  });
  if (missingTokens.length > 0) {
    setSessionTokens((current) => {
      const next = new Map(current);
      for (const [id, key] of missingTokens) next.set(id, key);
      return next;
    });
  }
  const processingForView = useMemo(
    () => processing.filter((notice) => notice.userId === userId && entryMatchesView(notice.direction, scannerMode)),
    [processing, userId, scannerMode],
  );
  const viewEntryIds = useMemo(() => new Set(viewEntries.map((entry) => entry.id)), [viewEntries]);

  // A batch outcome reloads the queue because cards just left. That refresh
  // must keep the line it recorded. Every other reload is a queue change.
  const loadQueue = useCallback(async (keepPartialLine = false) => {
    const scanRequest = scanEpoch.current + 1;
    scanEpoch.current = scanRequest;
    scanLive.current = [];
    try {
      const [pending, flagged, qr] = await Promise.all([
        listScanEntries(userId, 'pending'),
        listScanEntries(userId, 'flagged'),
        listScanEntries(userId, 'qr'),
      ]);
      if (scanEpoch.current !== scanRequest) return;
      const merged = scanLive.current.reduce(
        (list, event) => mergeScanEvent(list, event),
        [...pending, ...flagged, ...qr],
      );
      const mergedPending = merged.filter((entry) => entry.status === 'pending');
      setEntries(sortScansNewestFirst(merged));
      setSelectedIds((current) => current.filter((id) => mergedPending.some((entry) => entry.id === id)));
      setFailureById((current) => {
        if (current.size === 0) return current;
        const pendingIds = new Set(mergedPending.map((entry) => entry.id));
        let changed = false;
        const next = new Map<string, BatchFailureNotice>();
        for (const [id, notice] of current) {
          if (pendingIds.has(id)) next.set(id, notice);
          else changed = true;
        }
        return changed ? next : current;
      });
      if (!keepPartialLine) {
        setPartialLine(null);
        setBatchTakenOut(0);
      }
      setError('');
      setQueueLoaded(true);
      clearOfflineNotice();
      const epoch = inventoryEpoch.current + 1;
      inventoryEpoch.current = epoch;
      inventoryLive.current = [];
      void getInventoryList(undefined, userId)
        .then((items) => {
          if (inventoryEpoch.current !== epoch) return;
          const merged = inventoryLive.current.reduce(
            (list, event) => mergeInventoryEvent(list, event),
            items,
          );
          setInventory(merged);
          setInventoryReady(true);
          setPinnedNone((current) => reconcilePins(current, merged, entriesRef.current));
        })
        .catch(() => {
          // Keep the last list. An empty stand-in would mark every stock-out as nothing on hand.
        });
    } catch (requestError) {
      if (scanEpoch.current === scanRequest) {
        setError(inlineFailure(requestError, 'Unable to load scan queue.') ?? '');
      }
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void Promise.resolve().then(() => loadQueue());
  }, [loadQueue]);

  useEffect(() => {
    const refresh = () => { void loadQueue(true); };
    window.addEventListener('stockbot:item-changed', refresh);
    return () => window.removeEventListener('stockbot:item-changed', refresh);
  }, [loadQueue]);

  useEffect(() => () => {
    window.clearTimeout(captureHighlightTimer.current);
    setPartialLine(null);
    setBatchTakenOut(0);
  }, []);

  useEffect(() => {
    if (capturedBarcode === '') return;
    const node = document.querySelector('.scan-entry-card--just-captured, .processing-scan-card--just-captured, .qr-scan--just-captured');
    node?.scrollIntoView?.({ block: 'nearest' });
  }, [capturedBarcode, entries, processing]);

  // Load the reserved control-barcode strings so captureBarcode can classify a
  // scan as a mode switch instead of a product barcode, and seed the displayed
  // mode from the backend's current direction so a browser that connects after
  // a switch starts on the right mode. If the config cannot be loaded,
  // classification falls back to off (no crash) and scans post as usual.
  useEffect(() => {
    let cancelled = false;
    const epoch = modeEpoch.current;
    getScannerConfig()
      .then((config) => {
        if (cancelled || modeEpoch.current !== epoch) return;
        setScannerConfig(config);
        if (typeof config.connected === 'boolean') {
          setScannerConnected(config.connected);
        }
        if (config.currentMode === 'stock_in' || config.currentMode === 'stock_out') {
          acceptRemoteMode(config.currentMode);
        } else if (!modeKnownRef.current) {
          modeKnownRef.current = true;
          setModeKnown(true);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setScannerConfig(null);
        if (!modeKnownRef.current && modeEpoch.current === epoch) {
          modeKnownRef.current = true;
          setModeKnown(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [acceptRemoteMode]);

  useEffect(() => {
    let cancelled = false;
    const refreshConnection = () => {
      const epoch = modeEpoch.current;
      getScannerConfig()
        .then((config) => {
          if (cancelled || modeEpoch.current !== epoch) return;
          if (typeof config.connected === 'boolean') {
            setScannerConnected(config.connected);
          }
          if (config.currentMode === 'stock_in' || config.currentMode === 'stock_out') {
            acceptRemoteMode(config.currentMode);
          }
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(refreshConnection, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [acceptRemoteMode]);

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
    eventSource.addEventListener('scan', (message) => {
      const scanEntry = JSON.parse(eventText(message)) as ScanListEntry;
      if (scanEntry.direction === 'stock_in' && scanEntry.productId !== null && scanEntry.status === 'committed') {
        releasePinsRef.current(new Set([scanEntry.productId]));
      }
      setPartialLine(null);
      scanLive.current = [...scanLive.current, scanEntry];
      setEntries((current) => {
        const next = sortScansNewestFirst(mergeScanEvent(current, scanEntry));
        setSelectedIds((selected) => pruneSelection(selected, next));
        return next;
      });
      setProcessing((current) => settleProcessingNotice(current, scanEntry));
    });
    eventSource.addEventListener('scan_processing', (message) => {
      const notice = JSON.parse(eventText(message)) as ProcessingNotice;
      setProcessing((current) => addProcessingNotice(current, notice));
    });
    eventSource.addEventListener('scan_processing_failed', (message) => {
      const failure = JSON.parse(eventText(message)) as ProcessingFailure;
      setProcessing((current) => removeProcessingNotice(current, failure.id));
      setScanError(failure.message);
    });
    eventSource.addEventListener('scanner_mode', (message) => {
      const mode = scannerModeFromEventData(eventText(message));
      if (mode === null) return;
      modeEpoch.current += 1;
      acceptRemoteMode(mode);
    });
    eventSource.addEventListener('inventory', (message) => {
      const inventoryItem = JSON.parse(eventText(message)) as InventoryItem;
      inventoryLive.current = mergeInventoryEvent(inventoryLive.current, inventoryItem);
      setInventory((current) => mergeInventoryEvent(current, inventoryItem));
      setInventoryReady(true);
      if (inventoryItem.instanceCount > 0) {
        releasePinsRef.current(new Set([inventoryItem.item.productId]));
      }
    });
    eventSource.addEventListener('hint', (message) => {
      let hint: { type?: string };
      try {
        hint = JSON.parse(eventText(message)) as { type?: string };
      } catch {
        return;
      }
      if (hint.type !== 'scans' && hint.type !== 'rekey') return;
      if (document.visibilityState === 'hidden') return;
      void loadQueue(true);
    });
    eventSource.onopen = () => {
      if (poll !== 0) window.clearInterval(poll);
      poll = 0;
    };
    eventSource.onerror = () => {
      if (!stage1AuthActive() || poll !== 0 || document.visibilityState === 'hidden') return;
      poll = window.setInterval(() => {
        if (document.visibilityState === 'hidden') return;
        void loadQueue(true);
      }, 2000);
    };
    };
    const onSwitch = () => {
      setSelectedIds([]);
      setFailureById(new Map());
      setPinnedNone(new Map());
      setProcessing([]);
      setPartialLine(null);
      setScanError('');
      void loadQueue(true);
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
  }, [acceptRemoteMode, loadQueue]);

  const itemIdByProductId = useMemo(
    () => new Map(inventory.map((inventoryItem) => [inventoryItem.item.productId, inventoryItem.item.id])),
    [inventory],
  );
  usePaneSequence(sessionEntries.map((entry) => ({
    itemId: entry.productId === null ? null : itemIdByProductId.get(entry.productId),
    name: entry.product?.name ?? '',
  })), inventory.map((entry) => entry.item.id), !loading && inventoryReady);
  const onHandByProductId = useMemo(
    () => new Map(inventory.map((inventoryItem) => [inventoryItem.item.productId, inventoryItem.instanceCount])),
    [inventory],
  );
  const nothingOnHandIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of entries) {
      if (entry.status !== 'pending' || entry.direction !== 'stock_out' || entry.productId === null) continue;
      if (pinnedNone.has(entry.id) || scanReportsNothingOnHand(entry)) ids.add(entry.id);
    }
    return ids;
  }, [entries, pinnedNone]);

  const eligibleEntries = useMemo(
    () => viewEntries.filter((entry) => isBatchEligible(entry) && !nothingOnHandIds.has(entry.id)),
    [viewEntries, nothingOnHandIds],
  );
  const allEligibleSelected = eligibleEntries.length > 0
    && eligibleEntries.every((entry) => selectedIds.includes(entry.id));
  const selectedInView = viewEntries.filter((entry) => selectedIds.includes(entry.id) && !nothingOnHandIds.has(entry.id));
  const skippedBlocked = viewEntries.filter((entry) => nothingOnHandIds.has(entry.id) && !selectedIds.includes(entry.id)).length;
  const skipLine = selectedInView.length > 0 && skippedBlocked > 0
    ? confirmSkipsNothingOnHand(skippedBlocked)
    : null;
  const blockingFailures = [...failureById.values()].filter((notice) => notice.code !== CODE_NONE_ON_HAND);
  const skippedBanner = skippedNothingOnHandBanner(batchTakenOut, nothingOnHandIds.size);
  const queueRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (skippedBanner === null) return;
    const queue = queueRef.current;
    if (queue === null) return;
    queue.scrollTop = 0;
  }, [skippedBanner]);

  const rememberPin = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setCuedNothing(new Set(ids));
    setPinnedNone((current) => {
      const next = new Map(current);
      const ready = inventoryReadyRef.current;
      for (const id of ids) {
        const entry = entriesRef.current.find((row) => row.id === id);
        const productId = entry?.productId ?? null;
        const counted = productId === null ? undefined : onHandRef.current.get(productId);
        next.set(id, { onHand: ready ? (counted ?? null) : null, observed: ready });
      }
      return next;
    });
    setSelectedIds((current) => current.filter((id) => !ids.includes(id)));
  }, []);

  const releasePins = useCallback((productIds: ReadonlySet<string>) => {
    if (productIds.size === 0) return;
    const stocked = (entry: ScanListEntry | undefined) => (
      entry?.productId !== null && entry?.productId !== undefined && productIds.has(entry.productId)
    );
    setPinnedNone((current) => {
      let changed = false;
      const next = new Map(current);
      for (const [id] of current) {
        if (!stocked(entriesRef.current.find((row) => row.id === id))) continue;
        next.delete(id);
        changed = true;
      }
      return changed ? next : current;
    });
  }, []);

  useEffect(() => {
    entriesRef.current = entries;
    inventoryReadyRef.current = inventoryReady;
    onHandRef.current = onHandByProductId;
    releasePinsRef.current = releasePins;
  }, [entries, inventoryReady, onHandByProductId, releasePins]);

  // Writes the same scannerMode the magic barcode and the headless listener
  // share. A repeat of the current direction is not a change.
  const applyScannerMode = useCallback(async (mode: QueueView) => {
    if (mode !== 'stock_in' && mode !== 'stock_out') return;
    if (modeKnownRef.current && scannerModeRef.current === mode) return;
    holdLocalMode(mode);
    try {
      await setScannerMode(mode);
      setScanError('');
      clearOfflineNotice();
    } catch (requestError) {
      setScanError(inlineFailure(requestError, 'Unable to switch scanner mode.') ?? '');
    }
  }, [holdLocalMode]);

  // A notification click names the tab that holds the scans. The stored
  // direction covers a queue that was not mounted when the click happened.
  // A cold open from the service worker puts the same direction in the URL.
  useEffect(() => {
    const openDirection = (direction: unknown) => {
      if (direction !== 'stock_in' && direction !== 'stock_out') return;
      void applyScannerMode(direction);
    };
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('scanAlert');
    if (fromQuery === 'stock_in' || fromQuery === 'stock_out') {
      params.delete('scanAlert');
      const rest = params.toString();
      const path = window.location.pathname || '/';
      window.history.replaceState(window.history.state, '', `${rest === '' ? path : `${path}?${rest}`}${window.location.hash}`);
    }
    openDirection(fromQuery === 'stock_in' || fromQuery === 'stock_out' ? fromQuery : takeScanAlertDirection());
    const onOpen = (event: Event) => {
      takeScanAlertDirection();
      openDirection((event as CustomEvent<ScanAlertOpenDetail>).detail?.direction);
    };
    window.addEventListener(SCAN_ALERT_OPEN, onOpen);
    return () => window.removeEventListener(SCAN_ALERT_OPEN, onOpen);
  }, [applyScannerMode]);

  const handleViewChange = (value: string | null) => {
    if (value !== 'stock_in' && value !== 'stock_out') return;
    if (modeKnownRef.current && value === scannerModeRef.current) return;
    setSelectedIds([]);
    void applyScannerMode(value);
  };

  // Classify a scanned string against the configured control barcodes using the
  // same exact-match rule the backend classify() applies (no trimming or
  // case-folding beyond what BarcodeInputField already trims). Returns the mode
  // to switch to, or null when the string is an ordinary product barcode or the
  // config has not loaded yet.
  const classifyControlBarcode = (barcode: string): QueueView | null => {
    if (scannerConfig === null) return null;
    if (barcode === scannerConfig.stockInBarcode) return 'stock_in';
    if (barcode === scannerConfig.stockOutBarcode) return 'stock_out';
    return null;
  };

  const captureBarcode = async (barcode: string) => {
    setScanError('');
    setPartialLine(null);
    setBatchTakenOut(0);
    const targetMode = classifyControlBarcode(barcode);
    if (targetMode !== null) {
      // Show the switch immediately. The mode write and the scanner_mode event
      // confirm it; a config response that was already in flight is ignored.
      await applyScannerMode(targetMode);
      return;
    }
    try {
      // Stamp the entry with the selected mode so browser scans land in the
      // same view as the current direction, matching the headless listener
      // which stamps each entry with its Current_Mode. The ref is current even
      // when a camera frame arrives in the same turn as a mode tap.
      await createScanEntry({ barcode, direction: scannerModeRef.current, userId });
      await loadQueue();
    } catch (requestError) {
      setScanError(inlineFailure(requestError, 'Unable to add the scan.') ?? '');
    }
  };

  const noteCameraCapture = (barcode: string) => {
    const targetMode = classifyControlBarcode(barcode);
    if (targetMode !== null) {
      showToast({
        message: targetMode === 'stock_in' ? 'Switched to stock in' : 'Switched to stock out',
        color: targetMode === 'stock_in' ? 'blue' : 'orange',
        autoClose: 2000,
        position: 'top-center',
      });
    } else {
      setCapturedBarcode(barcode);
      window.clearTimeout(captureHighlightTimer.current);
      captureHighlightTimer.current = window.setTimeout(() => setCapturedBarcode(''), 4000);
      showToast({
        message: `Captured ${barcode}`,
        color: 'teal',
        autoClose: 2000,
        position: 'top-center',
      });
    }
    void captureBarcode(barcode);
  };

  const rememberBatchOutcome = (response: BatchCommitResponse) => {
    const notices = batchFailureNotices(response);
    setFailureById(new Map(notices.map((notice) => [notice.id, notice])));
    // The prefix belongs to this batch. A batch that saved everything leaves
    // nothing for a later lock or full disk to inherit.
    const unresolved = notices.some((notice) => notice.code !== CODE_NONE_ON_HAND);
    setConfirmedCount(unresolved ? (response.committedIds?.length ?? 0) : 0);
    const blockedIds = notices.filter((notice) => notice.code === CODE_NONE_ON_HAND).map((notice) => notice.id);
    rememberPin(blockedIds);
    setSelectedIds(notices.filter((notice) => notice.code !== CODE_NONE_ON_HAND).map((notice) => notice.id));
    const names: Record<string, string> = {};
    for (const entry of entries) {
      const name = entry.product?.name;
      if (name !== undefined && name !== '') names[entry.id] = name;
    }
    const committed = new Set(response.committedIds ?? []);
    const takenOut = entries.filter((entry) =>
      committed.has(entry.id) && entry.direction === 'stock_out',
    ).length;
    setBatchTakenOut(takenOut);
    setPartialLine(formatPartialRemoval(response, names));
    void loadQueue(true);
  };

  // The partial line belongs to the batch that just finished. Starting another
  // confirm retires it. A lock or a full disk stays until that confirm succeeds.
  const beginSingleConfirm = () => {
    setPartialLine(null);
    setBatchTakenOut(0);
  };

  // A confirm that succeeds, including this card on its own, makes a lock or a
  // full disk out of date. Those notices come down together. Item-specific codes
  // stay until that card is resolved. A confirm that fails leaves them up.
  const finishSingleConfirm = (entryId: string) => {
    setFailureById((current) => {
      const next = failuresAfterConfirm([...current.values()], entryId);
      if (next.length === current.size) return current;
      return new Map(next.map((notice) => [notice.id, notice]));
    });
  };

  // A lock or a full disk from one card is the banner, including the first time.
  // A notice already on that card stays. A new one is not the batch that saved
  // earlier scans, so that count does not prefix it.
  const noteStorageFailure = (entryId: string, code: string, message: string) => {
    setFailureById((current) => {
      if (current.has(entryId)) return current;
      setConfirmedCount(0);
      const next = new Map(current);
      next.set(entryId, { id: entryId, code, message });
      return next;
    });
  };

  const setEntrySelected = (entryId: string, selected: boolean) => {
    setSelectedIds((current) =>
      selected ? [...new Set([...current, entryId])] : current.filter((id) => id !== entryId),
    );
  };

  const refreshPairedScanners = useCallback(() => {
    listDevices()
      .then((devices) => setEverPaired(devices.some((row) => row.kind === 'esp32_scanner' && row.revokedAt == null)))
      .catch(() => setEverPaired(true));
  }, []);
  useEffect(() => {
    if (scannerConnected === false) refreshPairedScanners();
  }, [scannerConnected, refreshPairedScanners]);

  // Later refreshes keep the rows on screen. A loader is only for the first
  // paint, when there is nothing to shift under the user's finger.
  const showInitialLoader = loading && entries.length === 0;
  const offline = useSyncExternalStore(subscribeOfflineBanner, offlineBannerActive, () => false);
  const showRecovery = scannerConnected === false && !offline;

  const [opening, setOpening] = useState(false);
  useEffect(() => {
    let live = true;
    getSupplySettings()
      .then((settings) => { if (live) setOpening(settings.opening); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);

  return (
    <Stack gap={6} webHook="scan-page">
      {opening && <OpeningBanner onComplete={() => setOpening(false)} />}
      <div className="scan-page-tools scan-toolbar" data-testid="scan-page-tools">
        <BarcodeInputField onScan={(barcode) => void captureBarcode(barcode)} />
        <div className="scan-toolbar-primary">
          <Title order={1} webHook="scan-toolbar-title">Scan queue</Title>
          <Text
            size="xs"
            webHook={`scan-direction-hint scan-direction-hint--${scannerMode}`}
            role="status"
          >
            {!modeKnown ? '\u00a0' : scannerMode === 'stock_in' ? 'Scans add to stock' : 'Scans remove from stock'}
          </Text>
          {/* "Mode: stock_…" stays in the DOM for the queue banner matcher. */}
          <div role="alert" className={`scan-mode-switch scan-mode-switch--${scannerMode}`}>
            <span className="scan-mode-chip-key" aria-hidden="true">Mode: {modeKnown ? scannerMode : ''}</span>
          </div>
          <CameraScanner
            onScan={noteCameraCapture}
            onOpenChange={setCameraOpen}
            openRequest={cameraRequest}
            hideLauncher={showRecovery}
          />
          <Button
            size="xs"
            variant="default"
            webHook="scan-find-item"
            onPress={() => {
              setFindItemSession((session) => session + 1);
              setFindItemOpen(true);
            }}
          >
            {FIND_ITEM_BUTTON}
          </Button>
        </div>
        {scanError !== '' && (
          <Alert color="red" py={4}>
            {scanError}
          </Alert>
        )}
        {scannerConnected === true && !cameraOpen && (
          <Text size="xs" webHook="scan-status scan-status--on">
            Scanner connected
          </Text>
        )}
        {showRecovery && (
          <Group gap="xs" wrap="wrap" align="center" webHook={`scan-status ${everPaired ? 'scan-status--off' : 'scan-status--idle'}`}>
            <Text size="xs">{everPaired ? 'Scanner disconnected.' : 'No scanner connected.'}</Text>
            {!cameraOpen && (
              <Button size="compact-xs" variant="light" onPress={() => setCameraRequest((n) => n + 1)}>
                Scan with camera
              </Button>
            )}
            <Button size="compact-xs" variant="default" onPress={() => setPairingOpen(true)}>
              Connect a scanner
            </Button>
          </Group>
        )}
        {pairingOpen && (
          <Suspense fallback={null}>
            <PairingDialog
              opened={pairingOpen}
              householdName={householdName}
              pairingContext="scanner"
              onClose={() => {
                setPairingOpen(false);
                refreshPairedScanners();
              }}
            />
          </Suspense>
        )}
        <Tabs
          value={modeKnown ? scannerMode : ''}
          onChange={handleViewChange}
          color={scannerMode === 'stock_in' ? 'blue' : 'orange'}
          grow
          webHook={`scan-view-tabs scan-view-tabs--${scannerMode}`}
          data={[
            {
              value: 'stock_in',
              label: 'Stock in',
              rightSection: stockInCount > 0
                ? <Badge size="sm" webHook="scan-tab-count" aria-hidden>{formatReviewCount(stockInCount)}</Badge>
                : undefined,
            },
            {
              value: 'stock_out',
              label: 'Stock out',
              rightSection: stockOutCount > 0
                ? <Badge size="sm" webHook="scan-tab-count" aria-hidden>{formatReviewCount(stockOutCount)}</Badge>
                : undefined,
            },
          ]}
        />
        {sessionEntries.length > 0 && (
          <Group webHook="scan-batch-row" justify="flex-start" align="center" wrap="wrap" gap="xs">
            <Checkbox
              size="xs"
              label="Select all"
              aria-label="Select all eligible scans for batch approval"
              checked={allEligibleSelected}
              disabled={eligibleEntries.length === 0}
              onChange={() => setSelectedIds((current) => toggleSelectAll(
                viewEntries.filter((entry) => !nothingOnHandIds.has(entry.id)),
                current,
              ))}
            />
            <BatchReviewPanel
              selectedIds={selectedIds.filter((id) => viewEntryIds.has(id) && !nothingOnHandIds.has(id))}
              onStart={() => {
                setPartialLine(null);
                setBatchTakenOut(0);
              }}
              onComplete={rememberBatchOutcome}
            />
            {skipLine !== null && (
              <p className="scan-nothing-skip">
                <span className="scan-nothing-skip-mark" aria-hidden="true" />
                {skipLine}
              </p>
            )}
          </Group>
        )}
      </div>
      <div className="scan-page-queue" aria-label="Scan queue entries" ref={queueRef} style={queueColumn}>
        <FirstRunChecklist
          householdId={auth?.activeHouseholdId ?? ''}
          userId={userId}
          pendingScans={entries.length}
        />
        <ServerNoticeBanner
          shell
          text={batchFailureBannerText(blockingFailures, confirmedCount) ?? ''}
          partial={partialLine ?? ''}
        />
        {!offline && blockingFailures.length === 0 && skippedBanner !== null && (
          <Text
            role="status"
            webHook="scan-batch-banner scan-batch-banner--success scan-nothing-skipped"
            style={{ flexShrink: 0 }}
          >
            <strong>{`${batchTakenOut} taken out.`}</strong>
            {skippedBanner.slice(`${batchTakenOut} taken out.`.length)}
          </Text>
        )}
        {/* Amber cards carry their own message. The teal banner is the partial line, and the skipped-batch line above it. */}
        {!offline && blockingFailures.length === 0 && partialLine !== null && (
          <Text
            role="status"
            webHook="scan-batch-banner scan-batch-banner--success scan-batch-partial"
            style={{ flexShrink: 0 }}
          >
            {partialLine}
          </Text>
        )}
        {showInitialLoader && <Loader size="sm" aria-label="Loading scan queue" />}
        {error !== '' && (
          <Alert color="red" py={4}>
            {error}
          </Alert>
        )}
        {modeKnown && queueLoaded && !showInitialLoader && error === '' && viewEntries.length === 0 && processingForView.length === 0 && (
          <Text c="dimmed" size="sm">No pending scans.</Text>
        )}
        {modeKnown && qrEntries.map((entry) => (
          <QrScanCard
            key={entry.id}
            entry={entry}
            justCaptured={capturedBarcode !== '' && entry.barcode === capturedBarcode}
            onRescan={focusBarcodeScanner}
            onChanged={() => void loadQueue()}
          />
        ))}
        {modeKnown && processingForView.map((notice) => (
          <ProcessingScanCard
            key={notice.id}
            notice={notice}
            justCaptured={capturedBarcode !== '' && notice.barcode === capturedBarcode}
          />
        ))}
        {modeKnown && batches.map((batch, index) => {
          const key = sessionKeys[index] ?? '';
          const expanded = sessionExpansion[key] ?? index === 0;
          return (
            <ScanSessionCard
              key={key}
              entries={batch}
              expanded={expanded}
              onToggleExpanded={() => {
                setSessionExpansion((current) => ({
                  ...current,
                  [key]: !(current[key] ?? index === 0),
                }));
              }}
              directionLabel={scannerMode === 'stock_in' ? 'stock in' : 'stock out'}
              selectedIds={selectedIds}
              onSelectionChange={setSelectedIds}
              blockedIds={nothingOnHandIds}
              flat
            >
              {batch.map((entry) => {
                const notice = failureById.get(entry.id);
                return (
                <ScanEntryCard
                  key={entry.id}
                  entry={entry}
                  itemId={entry.productId === null ? undefined : itemIdByProductId.get(entry.productId)}
                  justCaptured={capturedBarcode !== '' && entry.barcode === capturedBarcode}
                  commitNotice={batchCardCommitNotice(notice?.code ?? '', notice?.message ?? '')}
                  commitCode={notice?.code ?? ''}
                  nothingOnHand={nothingOnHandIds.has(entry.id)}
                  cueNothingOnHand={cuedNothing.has(entry.id)}
                  selected={selectedIds.includes(entry.id) && !nothingOnHandIds.has(entry.id)}
                  onSelectedChange={(selected) => setEntrySelected(entry.id, selected)}
                  onConfirmStart={beginSingleConfirm}
                  onConfirmSuccess={() => finishSingleConfirm(entry.id)}
                  onBlocked={() => rememberPin([entry.id])}
                  onStorageFailure={(code, message) => noteStorageFailure(entry.id, code, message)}
                  onStocked={(productId) => releasePins(new Set([productId]))}
                  onChanged={() => void loadQueue()}
                  userId={userId}
                  householdId={auth?.activeHouseholdId ?? ''}
                />
                );
              })}
            </ScanSessionCard>
          );
        })}
      </div>
      <FindItemSheet
        key={findItemSession}
        opened={findItemOpen}
        direction={scannerMode}
        onClose={() => setFindItemOpen(false)}
        onInventoryChanged={() => void loadQueue(true)}
      />
    </Stack>
  );
};
