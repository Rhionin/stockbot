import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ProductLink } from '../inventory/ProductLink';
import { Alert, Avatar, Badge, Button, Card, Drawer, Group, Stack, Text, TextInput, Title } from '@stockbot/ui/primitives';
import { Checkbox } from '@stockbot/ui/primitives';
import { ApiError, commitBackfill, commitScanEntry, createProduct, createProductOverride, listLinkSuggestions, undoMove, updateProduct, updateScanEntry } from '../../api/client';
import {
  ADD_IT_AND_TAKE_IT_OUT,
  ADDED_AND_TAKEN_OUT,
  backfillFailureKind,
  CODE_CONFLICTING_FIELDS,
  CODE_LINK_TARGET_GONE,
  CODE_NONE_ON_HAND,
  CODE_NOT_PENDING,
  CODE_SCAN_NOT_FOUND,
  commitConflictBehavior,
  formatPartialRemoval,
  inlineFailure,
  LINK_EXISTING_SCAN_FAILURE,
  nothingOnHandBody,
  NOTHING_ON_HAND_TITLE,
  readOnHand,
  SERVER_ERROR_FALLBACK,
  type CommitScanResponse,
  type ScanListEntry,
} from '@stockbot/shared/contract';
import { dismissUndo, showUndo } from '../restock/undo';
import { clearOfflineNotice } from './offlineNotice';
import { FlaggedEntryResolver } from './FlaggedEntryResolver';
import { StockOutInstanceSelector } from './StockOutInstanceSelector';
import { ProvenanceBadge } from '../product/ProvenanceBadge';
import { heldByBanner, storageFailure } from './scanEntryErrors';
import { useUnitCountEditor } from './useUnitCountEditor';
import { useExpiryEditor } from './useExpiryEditor';
import { useGroupHint, usePackCount } from './useScanHintActions';
import { NamedProductOffer } from './NamedProductOffer';
import { useLinkOffer, useNewItemName } from './useLinkOffer';
import { ScanUnitStepper } from './ScanUnitStepper';
import { ScanExpirySlot } from './ScanExpirySlot';
import { ScanLinkOffer } from './ScanLinkOffer';

export interface ScanEntryCardProps {
  entry: ScanListEntry;
  selected: boolean;
  itemId?: string;
  justCaptured?: boolean;
  commitNotice?: string;
  commitCode?: string;
  nothingOnHand?: boolean;
  cueNothingOnHand?: boolean;
  onSelectedChange: (selected: boolean) => void;
  onChanged: () => void;
  onConfirmStart?: () => void;
  onConfirmSuccess?: () => void;
  onBlocked?: () => void;
  onStorageFailure?: (code: string, message: string) => void;
  onStocked?: (productId: string) => void;
  userId?: string;
  householdId?: string;
}

const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const ScanEntryCard = ({
  entry,
  selected,
  itemId,
  justCaptured = false,
  commitNotice = '',
  commitCode = '',
  nothingOnHand = false,
  cueNothingOnHand = false,
  onSelectedChange,
  onChanged,
  onConfirmStart,
  onConfirmSuccess,
  onBlocked,
  onStorageFailure,
  onStocked,
  userId,
  householdId = '',
}: ScanEntryCardProps) => {
  const blockedBodyId = useId();
  const articleRef = useRef<HTMLElement>(null);
  const [instanceId, setInstanceId] = useState('');
  const [localInstanceReload, setLocalInstanceReload] = useState(0);
  const [approving, setApproving] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const [removing, setRemoving] = useState(false);
  const [instancePickerOpen, setInstancePickerOpen] = useState(false);
  const [showChangeIndicator, setShowChangeIndicator] = useState(true);
  const [whatOpen, setWhatOpen] = useState(false);
  const [offerBackfill, setOfferBackfill] = useState(false);
  const [addedName, setAddedName] = useState('');
  const [namedProductId, setNamedProductId] = useState('');
  const sentenceToastId = useRef('');

  const isStockIn = entry.direction === 'stock_in';
  const isStockOut = entry.direction === 'stock_out';
  const unitCount = useUnitCountEditor(entry.id, entry.unitCount, onChanged);
  const expiry = useExpiryEditor(entry.id, entry.expiresAt, isStockIn, onChanged);
  const groupHint = useGroupHint(entry, onChanged);
  const pack = usePackCount(entry, onChanged);
  const link = useLinkOffer(commitCode);
  const linkOffer = link.offer;
  const rememberOffer = link.remember;
  const defining = linkOffer !== null && isStockOut;
  const newItem = useNewItemName(defining, entry.barcode, entry.product);

  // Show change indicator on mount and when unitCount changes
  useEffect(() => {
    // Intentional transient animation trigger, cleared by the cleanup timer below.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShowChangeIndicator(true);
    const timer = setTimeout(() => setShowChangeIndicator(false), 600);
    return () => clearTimeout(timer);
  }, [entry.unitCount]);

  // Pending confirmation is a list row. Flagged review stays a card.
  const flatRow = entry.status === 'pending';
  const [sawNothing, setSawNothing] = useState(nothingOnHand);
  if (nothingOnHand && !sawNothing) setSawNothing(true);
  if (sawNothing && !nothingOnHand && offerBackfill) {
    setSawNothing(false);
    setOfferBackfill(false);
  }
  const blocked = nothingOnHand || offerBackfill;
  const draftUnits = unitCount.draft;
  const offerUnits = Number.isInteger(draftUnits) && draftUnits >= 1 ? draftUnits : entry.unitCount;
  useLayoutEffect(() => {
    if (!cueNothingOnHand) return;
    articleRef.current?.focus();
  }, [cueNothingOnHand]);
  const articleLabel = nothingOnHand
    ? `Scan ${entry.barcode}, ${NOTHING_ON_HAND_TITLE}`
    : `Scan ${entry.barcode}`;

  const changeIndicatorClass = [
    'scan-entry-card',
    flatRow ? 'scan-entry-row' : undefined,
    blocked ? 'scan-entry-card--nothing' : undefined,
    blocked || !showChangeIndicator
      ? undefined
      : prefersReducedMotion()
        ? 'scan-entry-card--changed-static'
        : 'scan-entry-card--changed-animated',
    justCaptured ? 'scan-entry-card--just-captured' : undefined,
  ].filter(Boolean).join(' ');
  const motionState = justCaptured || (!blocked && showChangeIndicator && !prefersReducedMotion()) ? 'animating' : 'idle';
  const productName = entry.product?.name ?? (addedName !== '' ? addedName : 'Unknown product');
  const hint = entry.groupHint;
  const rememberedPack = pack.remembered;
  const scannedAtLabel = new Date(entry.scannedAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  const noteCommitted = (committed: ScanListEntry & CommitScanResponse) => {
    const note = formatPartialRemoval(committed);
    if (note !== null) showUndo({ detail: note });
  };

  const showCommitSentence = (message: string) => {
    if (message === '') return;
    sentenceToastId.current = showUndo({ detail: message, color: 'red' });
  };

  const dropGoneTarget = (productId: string) => {
    link.dropGoneTarget(productId);
    setInstancePickerOpen(false);
  };

  const showBackfillCard = (itemName = '') => {
    if (itemName !== '') setAddedName(itemName);
    setOfferBackfill(true);
    rememberOffer(null, false);
    setInstancePickerOpen(false);
  };

  // Replaces the ranked list. Returns a sentence when the read itself failed.
  const reloadLinkSuggestions = async (excludeId = ''): Promise<string> => {
    try {
      const listed = await listLinkSuggestions(entry.id);
      const own = entry.productId ?? '';
      const suggestions = (listed.suggestions ?? []).filter((row) =>
        (own === '' || row.productId !== own) && (excludeId === '' || row.productId !== excludeId));
      rememberOffer(suggestions, false);
      return '';
    } catch (requestError) {
      if (!(requestError instanceof ApiError)) return '';
      if (requestError.code === CODE_SCAN_NOT_FOUND || requestError.code === CODE_NOT_PENDING) onChanged();
      const message = inlineFailure(requestError, SERVER_ERROR_FALLBACK);
      return message !== null && message !== '' ? message : SERVER_ERROR_FALLBACK;
    }
  };

  // Card state stays here (picker, link offer, search). A lock or a full disk
  // is the banner. Nothing-on-hand becomes the amber backfill card, not a toast.
  const showCommitFailure = async (requestError: unknown, linkedProductId?: string, linkedName = ''): Promise<void> => {
    if (requestError instanceof ApiError && requestError.code === CODE_NONE_ON_HAND && isStockOut) {
      showBackfillCard(linkedName);
      onBlocked?.();
      return;
    }
    const storage = storageFailure(requestError);
    if (storage !== null) {
      onStorageFailure?.(storage.code, storage.message);
      return;
    }
    let message = inlineFailure(requestError, 'Unable to confirm scan.') ?? '';
    if (requestError instanceof ApiError) {
      const behavior = commitConflictBehavior(requestError.code);
      if (behavior.refreshSuggestions) {
        if (linkedProductId !== undefined) dropGoneTarget(linkedProductId);
        const suggestionError = await reloadLinkSuggestions(linkedProductId ?? '');
        if (suggestionError !== '') message = suggestionError;
      } else if (behavior.linkOffer) {
        setInstancePickerOpen(false);
        rememberOffer(behavior.hideEmptyMatch ? [] : requestError.suggestions, behavior.hideEmptyMatch);
      } else {
        rememberOffer(null, false);
        if (behavior.refreshInstances) {
          setInstancePickerOpen(true);
          setInstanceId('');
          setLocalInstanceReload((current) => current + 1);
        }
      }
      if (!behavior.showMessage) message = '';
      if (requestError.code === CODE_NOT_PENDING || requestError.code === CODE_SCAN_NOT_FOUND) onChanged();
    }
    if (heldByBanner(requestError)) return;
    showCommitSentence(message);
  };

  const handleApprove = async () => {
    setApproving(true);
    onConfirmStart?.();
    try {
      const pendingSave = unitCount.startSave();
      if (pendingSave !== undefined) await pendingSave;
      const committed = await commitScanEntry(entry.id, instanceId === '' ? undefined : instanceId);
      onConfirmSuccess?.();
      rememberOffer(null, false);
      clearOfflineNotice();
      setRemoveError('');
      noteCommitted(committed);
      if (isStockIn && entry.productId !== null) onStocked?.(entry.productId);
      onChanged();
    } catch (requestError) {
      await showCommitFailure(requestError, undefined, entry.product?.name ?? addedName);
    } finally {
      setApproving(false);
    }
  };

  const linkSuggestion = async (productId: string, itemName = '') => {
    setApproving(true);
    onConfirmStart?.();
    try {
      const committed = await commitScanEntry(entry.id, instanceId === '' ? undefined : instanceId, productId);
      onConfirmSuccess?.();
      rememberOffer(null, false);
      clearOfflineNotice();
      setRemoveError('');
      noteCommitted(committed);
      if (isStockIn) onStocked?.(productId);
      onChanged();
    } catch (requestError) {
      await showCommitFailure(requestError, productId, itemName);
    } finally {
      setApproving(false);
    }
  };

  const addAsNewItem = async () => {
    const name = newItem.name.trim();
    if (name === '') return;
    const linkingExisting = entry.productId !== null;
    setApproving(true);
    let createdId = '';
    try {
      const summary = entry.product ?? newItem.lookedUp.current;
      if (entry.productId !== null) {
        const catalogName = summary?.name.trim() ?? '';
        if (name !== catalogName && summary !== undefined && summary !== null) {
          await updateProduct(entry.productId, {
            name,
            category: summary.category ?? '',
            unitOfMeasure: summary.unitOfMeasure ?? '',
          });
        }
        const updated = await updateScanEntry(entry.id, { productId: entry.productId, status: 'pending' });
        setAddedName(name);
        if (readOnHand(updated) === 0) {
          showBackfillCard(name);
          onBlocked?.();
        } else {
          rememberOffer(null, false);
        }
        onChanged();
        return;
      }
      const created = await createProduct({
        name,
        category: summary?.category ?? '',
        unitOfMeasure: summary?.unitOfMeasure ?? '',
        barcode: entry.barcode,
      });
      if (created.id === '') throw new Error('Created product could not be loaded.');
      createdId = created.id;
      await createProductOverride({ barcode: entry.barcode, productId: created.id });
      const updated = await updateScanEntry(entry.id, { productId: created.id, status: 'pending' });
      setAddedName(name);
      setNamedProductId(created.id);
      if (readOnHand(updated) === 0) {
        showBackfillCard(name);
        onBlocked?.();
      } else {
        rememberOffer(null, false);
      }
      onChanged();
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.code === CODE_LINK_TARGET_GONE) {
        if (createdId !== '') dropGoneTarget(createdId);
        const suggestionError = await reloadLinkSuggestions(createdId);
        const gone = inlineFailure(requestError, SERVER_ERROR_FALLBACK) ?? '';
        showCommitSentence(suggestionError || gone || SERVER_ERROR_FALLBACK);
        return;
      }
      if (linkingExisting) {
        if (requestError instanceof ApiError && requestError.code === CODE_CONFLICTING_FIELDS) {
          const message = inlineFailure(requestError, LINK_EXISTING_SCAN_FAILURE);
          if (message !== null) showCommitSentence(message || LINK_EXISTING_SCAN_FAILURE);
          return;
        }
        if (requestError instanceof ApiError) {
          showCommitSentence(LINK_EXISTING_SCAN_FAILURE);
          return;
        }
        const message = inlineFailure(requestError, LINK_EXISTING_SCAN_FAILURE);
        if (message !== null) showCommitSentence(message || LINK_EXISTING_SCAN_FAILURE);
        return;
      }
      const message = inlineFailure(requestError, 'Unable to create product.');
      if (message !== null) showCommitSentence(message || 'Unable to create product.');
    } finally {
      setApproving(false);
    }
  };

  const showBackfillFailure = async (requestError: unknown) => {
    if (!(requestError instanceof ApiError)) {
      setOfferBackfill(false);
      const message = inlineFailure(requestError, SERVER_ERROR_FALLBACK);
      if (message !== null) showCommitSentence(message);
      return;
    }
    const message = requestError.message || SERVER_ERROR_FALLBACK;
    const kind = backfillFailureKind(requestError.code);
    if (kind === 'define') {
      setOfferBackfill(false);
      await showCommitFailure(requestError);
      return;
    }
    setOfferBackfill(false);
    showCommitSentence(message);
    if (kind === 'stock-out' || kind === 'reload') onChanged();
  };

  const handleBackfill = async () => {
    setApproving(true);
    try {
      const pendingSave = unitCount.startSave();
      if (pendingSave !== undefined) await pendingSave;
      if (itemId === undefined && entry.productId !== null) {
        const linked = await updateScanEntry(entry.id, { productId: entry.productId, status: 'pending' });
        const onHand = readOnHand(linked);
        if (onHand !== undefined && onHand > 0) {
          setOfferBackfill(false);
          onChanged();
          return;
        }
      }
      const result = await commitBackfill(entry.id);
      const moveId = result.backfill.stockInMoveId;
      dismissUndo(sentenceToastId.current);
      sentenceToastId.current = '';
      showUndo({
        detail: ADDED_AND_TAKEN_OUT,
        onUndo: moveId === '' ? undefined : () => {
          void undoMove(moveId)
            .then(() => {
              onChanged();
            })
            .catch((requestError: unknown) => {
              const message = inlineFailure(requestError, SERVER_ERROR_FALLBACK);
              if (message !== null) showCommitSentence(message || SERVER_ERROR_FALLBACK);
            });
        },
      });
      setOfferBackfill(false);
      onChanged();
    } catch (requestError) {
      await showBackfillFailure(requestError);
    } finally {
      setApproving(false);
    }
  };

  const handleRemove = async () => {
    setRemoving(true);
    setRemoveError('');
    try {
      await updateScanEntry(entry.id, { status: 'cancelled' });
      clearOfflineNotice();
      onChanged();
    } catch (requestError) {
      const storage = storageFailure(requestError);
      if (storage !== null) {
        onStorageFailure?.(storage.code, storage.message);
        return;
      }
      if (heldByBanner(requestError)) return;
      setRemoveError(inlineFailure(requestError, 'Unable to remove scan.') ?? '');
    } finally {
      setRemoving(false);
    }
  };

  const queueItem = (
    <>
      <div className="scan-entry-layout">
        <div className="scan-entry-check">
          {entry.status === 'pending' && (
            <Checkbox
              size="xs"
              aria-label="Select scan for batch approval"
              aria-describedby={blocked ? blockedBodyId : undefined}
              checked={blocked ? false : selected}
              disabled={blocked}
              onChange={(on) => onSelectedChange(on)}
            />
          )}
        </div>
        <ProductLink itemId={itemId} label={`Photo of ${productName}`}><Avatar
          webHook="scan-entry-avatar"
          src={entry.product?.imageUrl}
          name={productName}
          radius="sm"
          size={32}
        /></ProductLink>
        <div className="scan-entry-body">
          <div className="scan-entry-titleline">
            <Title order={3} size="sm" webHook="scan-entry-title"><ProductLink itemId={itemId}>{productName}</ProductLink></Title>
            {entry.status === 'flagged' && <Badge size="xs" color="orange">Flagged</Badge>}
          </div>
          <div className="scan-entry-meta">
            <Text size="xs" c="dimmed" span webHook="copyable-barcode">Barcode: {entry.barcode}</Text>
            <Text size="xs" c="dimmed" span>Scanned: {scannedAtLabel}</Text>
            <ProvenanceBadge externalSource={entry.product?.externalSource} />
          </div>
          {hint !== undefined && (
            <div className="scan-entry-hint">
              <Text size="xs">Looks like {hint.name}</Text>
              <Group gap={4} wrap="wrap">
                {hint.groupId !== undefined && entry.productId !== null && (
                  <Button size="compact-xs" loading={groupHint.busy} onPress={() => void groupHint.addToGroup()}>
                    Add to group
                  </Button>
                )}
                {entry.productId !== null && (
                  <Button size="compact-xs" variant="default" loading={groupHint.busy} onPress={() => void groupHint.notNow()}>
                    Not now
                  </Button>
                )}
              </Group>
            </div>
          )}
          {rememberedPack !== undefined && rememberedPack > 1 && (
            <Text size="xs" c="dimmed">Each barcode adds {rememberedPack} units</Text>
          )}
          {pack.ask && (
            <Group webHook="scan-entry-hint" gap={4} wrap="wrap" align="flex-end">
              <TextInput
                size="xs"
                label="How many units are in this pack?"
                value={pack.draft}
                onChangeText={pack.setDraft}
                inputMode="numeric"
              />
              <Button size="compact-xs" loading={pack.busy} onPress={() => void pack.remember()}>
                Remember
              </Button>
            </Group>
          )}
        </div>
      </div>

      {blocked && (
        <div className="scan-nothing">
          <span className="scan-nothing-mark" aria-hidden="true">!</span>
          <div className="scan-nothing-copy">
            <p className="scan-nothing-title" role={cueNothingOnHand ? 'status' : undefined}>{NOTHING_ON_HAND_TITLE}</p>
            <p className="scan-nothing-body" id={blockedBodyId}>{nothingOnHandBody(offerUnits)}</p>
          </div>
        </div>
      )}

      {entry.status === 'pending' && (
        <Group
          webHook={[
            flatRow ? 'scan-entry-actions scan-entry-row-controls' : 'scan-entry-actions',
            blocked ? 'scan-entry-actions--offer' : '',
          ].filter(Boolean).join(' ')}
          gap={flatRow ? 6 : 4}
          align="center"
          wrap="wrap"
          justify="flex-start"
        >
          <ScanUnitStepper editor={unitCount} inputRef={unitCount.inputRef} />
          {entry.direction !== null && (
            blocked ? (
              <div className="scan-entry-blocked-row">
                <Button
                  webHook="scan-entry-offer"
                  size="md"
                  loading={approving}
                  onPress={() => void handleBackfill()}
                >
                  {ADD_IT_AND_TAKE_IT_OUT}
                </Button>
                <button
                  type="button"
                  className="scan-entry-more"
                  aria-expanded={instancePickerOpen}
                  onClick={() => setInstancePickerOpen((open) => !open)}
                >
                  More
                </button>
              </div>
            ) : (
              <Group gap={4} wrap="nowrap">
                <Button
                  size="compact-xs"
                  loading={approving}
                  onPress={() => void handleApprove()}
                >
                  Confirm
                </Button>
                <Button
                  size="compact-xs"
                  variant="light"
                  color="red"
                  loading={removing}
                  onPress={() => void handleRemove()}
                >
                  Remove
                </Button>
              </Group>
            )
          )}
          {isStockIn && <ScanExpirySlot editor={expiry} inputRef={expiry.inputRef} />}
          {isStockOut && linkOffer === null && !blocked && (
            <button
              type="button"
              className="scan-entry-more"
              aria-expanded={instancePickerOpen}
              onClick={() => setInstancePickerOpen((open) => !open)}
            >
              More
            </button>
          )}
        </Group>
      )}

      {(unitCount.error !== '' || expiry.error !== '') && (
        <Stack gap={4} mt={4}>
          {unitCount.error !== '' && (
            <Alert color="red" py={4}>
              {unitCount.error}
            </Alert>
          )}
          {expiry.error !== '' && (
            <Alert color="red" py={4}>
              {expiry.error}
            </Alert>
          )}
        </Stack>
      )}

      {instancePickerOpen && blocked && (
        <Group justify="flex-end" mt={4}>
          <Button
            size="compact-xs"
            variant="light"
            color="red"
            loading={removing}
            onPress={() => void handleRemove()}
          >
            Remove
          </Button>
        </Group>
      )}
      {instancePickerOpen && isStockOut && linkOffer === null && !blocked && itemId !== undefined && (
        <div className="scan-entry-extra">
          <StockOutInstanceSelector
            itemId={itemId}
            value={instanceId}
            onChange={setInstanceId}
            reloadKey={localInstanceReload}
          />
        </div>
      )}
      {entry.status === 'flagged' && (
        <Group justify="flex-end" mt={4}>
          <Button size="compact-xs" onPress={() => setWhatOpen(true)}>
            What is it?
          </Button>
          <Button
            size="compact-xs"
            variant="light"
            color="red"
            loading={removing}
            onPress={() => void handleRemove()}
          >
            Remove
          </Button>
        </Group>
      )}

      {namedProductId !== '' && householdId !== '' && (
        <NamedProductOffer householdId={householdId} productId={namedProductId} barcode={entry.barcode} name={productName} />
      )}

      <Drawer opened={whatOpen} onClose={() => setWhatOpen(false)} position="bottom" title="What is it?" size="lg">
        {whatOpen && (
          <FlaggedEntryResolver
            entry={entry}
            onResolved={() => {
              setWhatOpen(false);
              onChanged();
            }}
          />
        )}
      </Drawer>

      {linkOffer !== null && (
        <ScanLinkOffer
          entryId={entry.id}
          suggestions={linkOffer}
          hideEmptyMatch={link.hideEmptyMatch}
          busy={approving}
          householdReload={link.householdReload}
          excludedProductId={link.excludedProductId}
          userId={userId}
          canAddNew={isStockOut}
          newItemName={newItem.name}
          onNewItemNameChange={newItem.type}
          onLink={(productId, name) => void linkSuggestion(productId, name)}
          onAddNew={() => void addAsNewItem()}
          onDismiss={() => rememberOffer(null, false)}
        />
      )}

      {commitNotice !== '' && commitCode !== CODE_NONE_ON_HAND && (
        <Alert color="red" py={4} mt={4}>{commitNotice}</Alert>
      )}
      {removeError !== '' && <Alert color="red" py={4} mt={4}>{removeError}</Alert>}
      {groupHint.error !== '' && <Alert color="red" py={4} mt={4}>{groupHint.error}</Alert>}
      {pack.error !== '' && <Alert color="red" py={4} mt={4}>{pack.error}</Alert>}
    </>
  );

  if (flatRow) {
    return (
      <article ref={articleRef} tabIndex={-1} className={changeIndicatorClass} data-motion={motionState} aria-label={articleLabel}>
        {queueItem}
      </article>
    );
  }

  return (
    <article ref={articleRef} tabIndex={-1} className={changeIndicatorClass} data-motion={motionState} aria-label={articleLabel}>
      <Card withBorder padding="xs" radius="md" webHook="scan-entry-card-box">
        {queueItem}
      </Card>
    </article>
  );
};
