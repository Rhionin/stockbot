import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ProductLink } from '../inventory/ProductLink';
import { Alert, Avatar, Badge, Button, Card, Group, Stack, Text, TextInput, Title } from '@stockbot/ui/primitives';
import { Checkbox } from '@stockbot/ui/primitives';
import { ApiError, commitBackfill, commitScanEntry, undoMove, updateScanEntry } from '../../api/client';
import {
  ADD_IT_AND_TAKE_IT_OUT,
  ADDED_AND_TAKEN_OUT,
  backfillFailureKind,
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
import { StockOutInstanceSelector } from './StockOutInstanceSelector';
import { ProvenanceBadge } from '../product/ProvenanceBadge';
import { heldByBanner, storageFailure } from './scanEntryErrors';
import { useUnitCountEditor } from './useUnitCountEditor';
import { useExpiryEditor } from './useExpiryEditor';
import { useGroupHint, usePackCount } from './useScanHintActions';
import { useNameItAndGo, useUnknownName } from './useNameItAndGo';
import { UnknownScanRow } from './UnknownScanRow';
import { ScanUnitStepper } from './ScanUnitStepper';
import { ScanExpirySlot } from './ScanExpirySlot';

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
  const [needsName, setNeedsName] = useState(false);
  const [offerBackfill, setOfferBackfill] = useState(false);
  const [addedName, setAddedName] = useState('');
  const sentenceToastId = useRef('');

  const isStockIn = entry.direction === 'stock_in';
  const isStockOut = entry.direction === 'stock_out';
  const unitCount = useUnitCountEditor(entry.id, entry.unitCount, onChanged);
  const expiry = useExpiryEditor(entry.id, entry.expiresAt, isStockIn, onChanged);
  const groupHint = useGroupHint(entry, onChanged);
  const pack = usePackCount(entry, onChanged);
  const batchNeedsName = commitCode !== '' && commitConflictBehavior(commitCode).needsName;
  const unknown = entry.status === 'flagged'
    || (entry.status === 'pending' && entry.direction !== null
      && (entry.productId === null || needsName || batchNeedsName));
  const unknownName = useUnknownName(unknown, entry.barcode, entry.product);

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

  const showBackfillCard = (itemName = '') => {
    if (itemName !== '') setAddedName(itemName);
    setOfferBackfill(true);
    setInstancePickerOpen(false);
  };

  // Card state stays here (picker, name row). A lock or a full disk is the
  // banner. Nothing-on-hand becomes the amber backfill card, not a toast.
  const showCommitFailure = (requestError: unknown, linkedName = ''): void => {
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
      if (behavior.needsName) {
        setNeedsName(true);
        setInstancePickerOpen(false);
      } else if (behavior.refreshInstances) {
        setInstancePickerOpen(true);
        setInstanceId('');
        setLocalInstanceReload((current) => current + 1);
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
      clearOfflineNotice();
      setRemoveError('');
      noteCommitted(committed);
      if (isStockIn && entry.productId !== null) onStocked?.(entry.productId);
      onChanged();
    } catch (requestError) {
      showCommitFailure(requestError, entry.product?.name ?? addedName);
    } finally {
      setApproving(false);
    }
  };

  const nameIt = useNameItAndGo({
    entry,
    units: offerUnits,
    name: unknownName.name,
    beforeSave: unitCount.startSave,
    onChanged,
    onStocked,
    onFailure: (requestError) => {
      const storage = storageFailure(requestError);
      if (storage !== null) {
        onStorageFailure?.(storage.code, storage.message);
        return;
      }
      if (heldByBanner(requestError)) return;
      showCommitSentence(requestError instanceof ApiError
        ? LINK_EXISTING_SCAN_FAILURE
        : inlineFailure(requestError, LINK_EXISTING_SCAN_FAILURE) || LINK_EXISTING_SCAN_FAILURE);
    },
  });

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
      showCommitFailure(requestError);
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
          {entry.direction !== null && !unknown && (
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
          {isStockOut && !unknown && !blocked && (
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
      {instancePickerOpen && isStockOut && !unknown && !blocked && itemId !== undefined && (
        <div className="scan-entry-extra">
          <StockOutInstanceSelector
            itemId={itemId}
            value={instanceId}
            onChange={setInstanceId}
            reloadKey={localInstanceReload}
          />
        </div>
      )}
      {unknown && (
        <UnknownScanRow
          entryId={entry.id}
          stockOut={isStockOut}
          units={offerUnits}
          name={unknownName.name}
          busy={nameIt.busy}
          removing={removing}
          onNameChange={unknownName.type}
          onSave={() => void nameIt.save()}
          onRemove={() => void handleRemove()}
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
