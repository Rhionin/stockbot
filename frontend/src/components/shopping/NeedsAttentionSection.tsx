import { useMemo, useState } from 'react';
import { Anchor, Button, Group, Stack, Text, Title } from '@stockbot/ui/primitives';
import { authorizeProvider, resolveUnknownProvision } from '../../api/client';
import { showUndo } from '../restock/undo';
import { saveNoBarcode } from './noBarcodeMark';
import { inlineFailure } from '@stockbot/shared/contract';
import { krogerAppAskAdminConnect, type StoreNameContext } from '@stockbot/shared/krogerAppCopy';
import {
  STUCK_ROW_LABEL,
  UNNAMED_PRODUCT_NAME,
  askAdminReconnect,
  connectButtonAria,
  connectButtonLabel,
  connectionGroupHeading,
  needsAttentionHeading,
  reconnectButtonLabel,
  storeDisabledNotice,
  withStuckSuffix,
  attentionGroupTitle,
} from '@stockbot/shared/listCopy';
import {
  PROVISION_CHECK_IN_CART,
  PROVISION_CHECK_NOT_IN_CART,
  PROVISION_RESOLVE_FAILED,
  provisionCheckInCartAria,
  provisionCheckNotInCartAria,
} from '@stockbot/shared/provisionExportUX';
import type { ShoppingListStatusResponse } from '@stockbot/shared/types';
import { groupGoalCopy } from '../groups/groupGoalCopy';
import { NO_BARCODE_BUTTON, NO_BARCODE_FAILED, NO_BARCODE_MARKED, NO_BARCODE_UNDO_FAILED, noBarcodeButtonAria } from './shoppingCopy';
import { buildAttentionModel, type AttentionBlock, type AttentionRow } from './needsAttentionModel';

export interface NeedsAttentionSectionProps {
  status: ShoppingListStatusResponse | null;
  storeCtx: StoreNameContext;
  /** Refetch the list after a fix changed something. */
  onChanged: () => void;
  /** The product behind an item, so a row flagged for a missing barcode can be marked as having none. */
  productIdForItem?: (itemId: string) => string | undefined;
}


const actionHeight = { height: 44 };
const displayName = (row: AttentionRow) => (row.name.trim() === '' ? UNNAMED_PRODUCT_NAME : row.name);

export const NeedsAttentionSection = ({ status, storeCtx, onChanged, productIdForItem }: NeedsAttentionSectionProps) => {
  const model = useMemo(() => buildAttentionModel(status, storeCtx), [status, storeCtx]);
  const [pending, setPending] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const storeDisabled = status?.storeDisabled ?? null;

  const setError = (key: string, message: string) =>
    setErrors((current) => {
      const next = new Map(Object.entries(current));
      if (message === '') next.delete(key);
      else next.set(key, message);
      return Object.fromEntries(next);
    });

  const connect = async (blockId: string, providerId: string) => {
    setPending(blockId);
    setError(blockId, '');
    try {
      const { authorizationUrl } = await authorizeProvider(providerId);
      window.location.assign(authorizationUrl);
    } catch (requestError) {
      setError(blockId, inlineFailure(requestError, 'Unable to start the connection.') ?? '');
      setPending('');
    }
  };

  const answer = async (row: AttentionRow, reachedProvider: boolean) => {
    const { entryId, providerId } = row.attention.fix.target;
    if (entryId === null || providerId === null) return;
    setPending(row.key);
    setError(row.key, '');
    try {
      await resolveUnknownProvision(entryId, providerId, reachedProvider);
      onChanged();
    } catch {
      setError(row.key, PROVISION_RESOLVE_FAILED);
    } finally {
      setPending('');
    }
  };

  const noBarcodeProduct = (row: AttentionRow): string | undefined => {
    if (row.attention.reason !== 'no_barcode') return undefined;
    const { productId, itemId } = row.attention.fix.target;
    if (productId !== null) return productId;
    return itemId === null ? undefined : productIdForItem?.(itemId);
  };

  const undoNoBarcode = (name: string, productId: string) => {
    saveNoBarcode(productId, false).then(onChanged, () => {
      showUndo({ title: name, detail: NO_BARCODE_UNDO_FAILED, color: 'red' });
    });
  };

  const markNoBarcode = async (row: AttentionRow, productId: string) => {
    setPending(row.key);
    setError(row.key, '');
    try {
      await saveNoBarcode(productId, true);
      onChanged();
      const name = displayName(row);
      showUndo({ title: name, detail: NO_BARCODE_MARKED, onUndo: () => undoNoBarcode(name, productId) });
    } catch (requestError) {
      // An offline or server notice already shows app-wide, so only other failures get a line here.
      setError(row.key, inlineFailure(requestError, NO_BARCODE_FAILED) ?? '');
    } finally {
      setPending('');
    }
  };

  const notice = storeDisabled === null
    ? null
    : <Text size="sm" role="status" webHook="needs-attention-notice">{storeDisabledNotice(storeCtx)}</Text>;

  if (model.flaggedCount === 0) {
    return notice === null ? null : <div className="needs-attention">{notice}</div>;
  }

  const renderConnectionAction = (block: AttentionBlock) => {
    if (storeDisabled !== null) return null;
    const fixes = block.rows.map((row) => row.attention.fix);
    const providerId = fixes.map((fix) => fix.target.providerId).find((id) => id !== null) ?? null;
    const reconnect = block.connection === 'reconnect';
    const allowed = fixes.every((fix) => fix.code === 'connect_store' && fix.allowed);
    if (allowed && providerId !== null) {
      return (
        <Button
          webHook="needs-attention-action"
          style={actionHeight}
          aria-label={reconnect ? undefined : connectButtonAria(storeCtx)}
          loading={pending === block.id}
          onPress={() => void connect(block.id, providerId)}
        >
          {reconnect ? reconnectButtonLabel(storeCtx) : connectButtonLabel(storeCtx)}
        </Button>
      );
    }
    if (fixes.every((fix) => fix.code === 'connect_store')) {
      return <Text size="sm">{reconnect ? askAdminReconnect(storeCtx) : krogerAppAskAdminConnect(storeCtx)}</Text>;
    }
    return null;
  };

  // A row's own fix sits at the row's right: the two cart answers, or "Doesn't have one" for a missing barcode.
  const renderRowAction = (row: AttentionRow, kind: AttentionBlock['kind']) => {
    const busy = pending === row.key;
    const name = displayName(row);
    if (kind === 'answer') {
      return (
        <Group gap="xs" wrap="nowrap">
          <Button webHook="needs-attention-row-action" style={actionHeight} variant="light" size="compact-sm"
            aria-label={provisionCheckInCartAria(name)} loading={busy} onPress={() => void answer(row, true)}>
            {PROVISION_CHECK_IN_CART}
          </Button>
          <Button webHook="needs-attention-row-action" style={actionHeight} variant="subtle" size="compact-sm"
            aria-label={provisionCheckNotInCartAria(name)} loading={busy} onPress={() => void answer(row, false)}>
            {PROVISION_CHECK_NOT_IN_CART}
          </Button>
        </Group>
      );
    }
    const productId = noBarcodeProduct(row);
    if (productId === undefined) return null;
    return (
      <Button webHook="needs-attention-row-action" style={actionHeight} variant="subtle" size="compact-sm"
        aria-label={noBarcodeButtonAria(name)} loading={busy} onPress={() => void markNoBarcode(row, productId)}>
        {NO_BARCODE_BUTTON}
      </Button>
    );
  };

  const renderRow = (row: AttentionRow, kind: AttentionBlock['kind']) => (
    <li key={row.key} className="needs-attention-row">
      <div className="needs-attention-row__text">
        <span className="needs-attention-name">{displayName(row)}</span>
        {row.attention.stuck && <Text size="xs" fw={600} c="red">{STUCK_ROW_LABEL}</Text>}
      </div>
      {row.attention.reason === 'not_planned' && row.attention.fix.target.groupId !== null && (
        <Anchor
          size="sm"
          to={`/groups/${row.attention.fix.target.groupId}`}
          aria-label={`${groupGoalCopy.openGroupSettings} ${displayName(row)}`}
        >
          {groupGoalCopy.openGroupSettings}
        </Anchor>
      )}
      {kind !== 'connection' && renderRowAction(row, kind)}
      {kind !== 'connection' && errors[row.key] !== undefined && (
        <Text size="sm" c="red" role="alert">{errors[row.key]}</Text>
      )}
    </li>
  );

  const renderBlock = (block: AttentionBlock) => {
    const connection = block.kind === 'connection' && block.connection !== null ? block.connection : null;
    // A reason group reads as a short heading with its count, then one row per item; the
    // reason is said once in the heading instead of once per item.
    const title = connection !== null
      ? connectionGroupHeading(block.rows.length, connection, storeCtx)
      : attentionGroupTitle(block.heading, block.rows.length);
    const headline = block.stuck > 0 ? withStuckSuffix(title, block.stuck) : title;
    const connectionError = errors[block.id];
    const rows = (
      <ul className={connection !== null ? 'needs-attention-names' : 'needs-attention-names needs-attention-rows'}>
        {block.rows.map((row) => renderRow(row, block.kind))}
      </ul>
    );
    const heading = (
      <Stack gap="xs" webHook="needs-attention-text">
        <Text fw={600} size="sm">{headline}</Text>
      </Stack>
    );
    return (
      <div
        key={block.id}
        className="needs-attention-block"
        role="group"
        aria-label={headline}
        data-layout={connection !== null ? 'stacked' : 'rows'}
        data-stuck={block.stuck > 0 ? 'true' : 'false'}
      >
        {heading}
        {connection !== null && (
          <Stack gap="xs" webHook="needs-attention-fix">
            {renderConnectionAction(block)}
            {connectionError !== undefined && <Text size="sm" c="red" role="alert">{connectionError}</Text>}
          </Stack>
        )}
        {rows}
      </div>
    );
  };

  return (
    <section className="needs-attention" aria-labelledby="needs-attention-heading">
      <Title order={2} size="h5" id="needs-attention-heading">{needsAttentionHeading(model.flaggedCount)}</Title>
      {notice}
      {model.blocks.map(renderBlock)}
    </section>
  );
};
