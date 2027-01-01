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

  const renderAnswer = (row: AttentionRow) => {
    const busy = pending === row.key;
    const name = displayName(row);
    return (
      <Stack gap="xs">
        <Group gap="xs" wrap="wrap">
          <Button
            webHook="needs-attention-action"
            style={actionHeight}
            variant="light"
            aria-label={provisionCheckInCartAria(name)}
            loading={busy}
            onPress={() => void answer(row, true)}
          >
            {PROVISION_CHECK_IN_CART}
          </Button>
          <Button
            webHook="needs-attention-action"
            style={actionHeight}
            variant="default"
            aria-label={provisionCheckNotInCartAria(name)}
            loading={busy}
            onPress={() => void answer(row, false)}
          >
            {PROVISION_CHECK_NOT_IN_CART}
          </Button>
        </Group>
        {errors[row.key] !== undefined && <Text size="sm" c="red" role="alert">{errors[row.key]}</Text>}
      </Stack>
    );
  };

  const renderBlock = (block: AttentionBlock) => {
    const headline = block.kind === 'connection' && block.connection !== null
      ? connectionGroupHeading(block.rows.length, block.connection, storeCtx)
      : block.sentence;
    const [only] = block.rows;
    const connectionError = errors[block.id];
    // A shared connection fix leads with its heading and action; a row's name leads its own sentence.
    const connection = block.kind === 'connection';
    // Rows with their own action read as a plain list of rows: name on the left, a compact
    // action on the right, like the Shopping List rows, instead of bullets over big buttons.
    const rowActions = block.rows.some((row) => noBarcodeProduct(row) !== undefined);
    const names = (
      <ul className={rowActions ? 'needs-attention-names needs-attention-rows' : 'needs-attention-names'}>
        {block.rows.map((row) => {
          const noBarcodeProductId = noBarcodeProduct(row);
          return (
          <li key={row.key} className={rowActions ? 'needs-attention-row' : undefined}>
            <span className="needs-attention-name">{displayName(row)}</span>
            {block.kind !== 'answer' && row.attention.stuck && (
              <Text size="xs" fw={600} c="red">{STUCK_ROW_LABEL}</Text>
            )}
            {row.attention.reason === 'not_planned' && row.attention.fix.target.groupId !== null && (
              <Anchor
                size="sm"
                to={`/groups/${row.attention.fix.target.groupId}`}
                aria-label={`${groupGoalCopy.openGroupSettings} ${displayName(row)}`}
              >
                {groupGoalCopy.openGroupSettings}
              </Anchor>
            )}
            {noBarcodeProductId !== undefined && (
              <Button
                webHook="needs-attention-row-action"
                style={actionHeight}
                variant="subtle"
                size="compact-sm"
                aria-label={noBarcodeButtonAria(displayName(row))}
                loading={pending === row.key}
                onPress={() => void markNoBarcode(row, noBarcodeProductId)}
              >
                {NO_BARCODE_BUTTON}
              </Button>
            )}
            {noBarcodeProductId !== undefined && errors[row.key] !== undefined && (
              <Text size="sm" c="red" role="alert">{errors[row.key]}</Text>
            )}
          </li>
          );
        })}
      </ul>
    );
    const text = (
      <Stack gap="xs" webHook="needs-attention-text">
        <Text fw={600} size="sm">
          {block.kind !== 'answer' && block.stuck > 0 ? withStuckSuffix(headline, block.stuck) : headline}
        </Text>
      </Stack>
    );
    const fix = (
      <Stack gap="xs" webHook="needs-attention-fix">
        {block.kind === 'connection' && renderConnectionAction(block)}
        {block.kind === 'connection' && connectionError !== undefined && (
          <Text size="sm" c="red" role="alert">{connectionError}</Text>
        )}
        {block.kind === 'answer' && only !== undefined && renderAnswer(only)}
      </Stack>
    );
    return (
      <div
        key={block.id}
        className="needs-attention-block"
        role="group"
        aria-label={headline}
        data-layout={block.kind === 'connection' ? 'stacked' : 'columns'}
        data-stuck={block.stuck > 0 ? 'true' : 'false'}
      >
        {block.kind === 'answer' && only?.attention.stuck === true && (
          <div className="needs-attention-label">
            <Text size="sm" fw={600} c="red">{STUCK_ROW_LABEL}</Text>
          </div>
        )}
        {connection ? <>{text}{fix}{names}</> : <>{names}{text}{fix}</>}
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
