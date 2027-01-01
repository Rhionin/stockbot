import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ApiError, addItemCategory, clearItemTarget, createGroup, listSuggestions, removeGroupMember, removeItemCategory, setItemTarget,
} from '../../api/client';
import type { GroupSuggestion, InventoryItem } from '@stockbot/shared/types';
import { inlineFailure } from '@stockbot/shared/contract';
import { AddToGroupSheet } from './AddToGroupSheet';
import { WhereToBuySheet } from '../stores/WhereToBuySheet';
import { ItemDetailSheet } from './ItemDetailSheet';
import { loadItemDetail, type ItemDetailData } from './loadItemDetail';
import { usePaneHost } from './paneContext';
import { TargetChain } from '../restock/TargetCard';
import { TargetEditor } from '../restock/TargetEditor';

/** One pane for every host, with Inventory's cached data available offline. */
export function SharedItemPane() {
  const { itemId, state, close, openChild, inventory } = usePaneHost();
  const navigate = useNavigate();
  const [revision, setRevision] = useState(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [actionError, setActionError] = useState('');
  const [resultItemId, setResultItemId] = useState(itemId);
  const [result, setResult] = useState<{ id: string; data: ItemDetailData | null; error: string } | null>(null);
  if (resultItemId !== itemId) {
    setResultItemId(itemId);
    setResult(null);
    setActionError('');
  }
  const [suggestions, setSuggestions] = useState<GroupSuggestion[]>([]);
  const refresh = () => {
    setRevision((current) => current + 1);
    window.dispatchEvent(new Event('stockbot:item-changed'));
  };
  const refreshStanding = () => {
    setHistoryRevision((value) => value + 1);
    refresh();
  };
  useEffect(() => {
    if (!itemId) return undefined;
    let active = true;
    void loadItemDetail(itemId).then((data) => {
      if (active) setResult({ id: itemId, data, error: '' });
    }).catch((error: unknown) => {
      if (active) setResult({ id: itemId, data: null, error: error instanceof ApiError && error.status === 404 ? '' : (inlineFailure(error, 'Unable to load item.') ?? '') });
    });
    void listSuggestions().then((items) => { if (active) setSuggestions(items); }).catch(() => { if (active) setSuggestions([]); });
    return () => { active = false; };
  }, [itemId, revision]);

  const current = result?.id === itemId ? result : null;
  const data = current?.data ?? null;
  const cached = inventory?.items.find((entry) => entry.item.id === itemId) ?? null;
  const item: InventoryItem | null = data && itemId ? {
    item: { id: itemId, productId: data.product.id, product: data.product, userId: '', targetQuantity: null, createdAt: data.product.createdAt, replenishmentMode: 'target' },
    instanceCount: data.history.onHand,
    nearExpiryCount: data.instances.filter((instance) => instance.expiryStatus === 'near_expiry').length,
    expiredCount: data.instances.filter((instance) => instance.expiryStatus === 'expired').length,
    needsAttention: false,
  } : inventory?.offline ? cached : null;
  const restockItem = data?.restock ?? (inventory?.offline && itemId ? inventory.restock?.items.find((entry) => entry.itemId === itemId) : null) ?? null;
  const group = data?.group ?? (item ? cached?.group : null);
  const child = itemId ? state?.overlay ?? null : null;
  const fail = (fallback: string) => (error: unknown) => setActionError(inlineFailure(error, fallback) ?? '');
  const openCategory = (id: string) => { void navigate(`/inventory/categories/${id}`); };
  const restockCategoryId = restockItem?.level === 'category'
    ? (restockItem.categories.find((entry) => entry.name === restockItem.levelName) ?? restockItem.categories[0])?.id
    : undefined;
  return <>
    <ItemDetailSheet
      itemId={itemId} item={item} instances={data?.instances ?? null} barcodes={data?.product.barcodes ?? null} provenance={data?.product ?? null}
      previewItem={!current ? cached : null}
      loading={itemId !== null && !item && (!current || !!inventory?.loading)} loadError={actionError || current?.error || inventory?.error || ''}
      offlineWithData={!!inventory?.offline && !!item} knownAt={inventory?.knownAt ?? ''} groupName={group?.name ?? null} groupId={group?.id ?? null}
      restockItem={restockItem} section={state?.section ?? null} child={child}
      onClose={close} onEditTarget={() => openChild('target')}
      onOpenCategory={openCategory}
      onAddCategory={restockItem && itemId ? () => {
        const next = (data?.categories ?? inventory?.restock?.categories ?? []).find((category) => !restockItem.categories.some((member) => member.id === category.id));
        if (next) void addItemCategory(itemId, next.id).then(refreshStanding);
      } : undefined}
      onRemoveCategory={(id) => { if (itemId) void removeItemCategory(itemId, id).then(refreshStanding); }}
      onAddToGroup={() => openChild('group')}
      onWhereToBuy={() => openChild('stores')}
      onRemoveFromGroup={group && item ? () => {
        setActionError('');
        void removeGroupMember(group.id, item.item.productId).then(refreshStanding, fail('Unable to remove that product.'));
      } : undefined}
      onStartGroup={item ? () => {
        setActionError('');
        void createGroup(item.item.product.name, [item.item.productId])
          .then((created) => { void navigate(`/groups/${created.id}`); }, fail('Unable to create the group.'));
      } : undefined}
      onHandChange={(delta) => {
        if (itemId) inventory?.onHandChange(itemId, delta);
        refreshStanding();
      }}
      onQuietSaved={refresh}
      historyRevision={historyRevision}
    />
    {item && child === 'group' && <AddToGroupSheet opened productId={item.item.productId} productName={item.item.product.name}
      fromGroupId={group?.id} groups={data?.groups ?? inventory?.groups ?? []} suggestions={data ? suggestions : inventory?.suggestions ?? []}
      onClose={close} onChanged={() => { close(); refreshStanding(); }} />}
    {item && child === 'stores' && <WhereToBuySheet opened target={{ kind: 'product', id: item.item.productId, name: item.item.product.name }} onClose={close} />}
    <TargetEditor opened={child === 'target'} sessionId={itemId ?? ''} title={`Restock target for ${item?.item.product.name ?? ''}`}
      initial={restockItem?.target} onClose={close} onSave={async (target) => { if (itemId) { await setItemTarget(itemId, target); refreshStanding(); } }}
      explain={restockItem ? (
        <TargetChain
          item={restockItem}
          onUseBroader={restockItem.useAction && itemId ? () => { void clearItemTarget(itemId).then(() => { close(); refreshStanding(); }); } : undefined}
          onOpenCategory={restockCategoryId ? () => openCategory(restockCategoryId) : undefined}
        />
      ) : undefined} />
  </>;
}
