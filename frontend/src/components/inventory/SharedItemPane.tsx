import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, addItemCategory, clearItemTarget, listSuggestions, removeItemCategory, setItemTarget } from '../../api/client';
import type { GroupSuggestion, InventoryItem } from '@stockbot/shared/types';
import { inlineFailure } from '@stockbot/shared/contract';
import { AddToGroupSheet } from './AddToGroupSheet';
import { ItemDetailSheet } from './ItemDetailSheet';
import { loadItemDetail, type ItemDetailData } from './loadItemDetail';
import { usePaneHost } from './paneContext';
import { itemHand } from './shelf';
import { TargetEditor } from '../restock/TargetEditor';

/** Item content for hosts that do not already own the Inventory sheet. */
export function SharedItemPane() {
  const { itemId, state, close, openChild } = usePaneHost();
  const navigate = useNavigate();
  const [revision, setRevision] = useState(0);
  const [resultItemId, setResultItemId] = useState(itemId);
  const [result, setResult] = useState<{ id: string; data: ItemDetailData | null; error: string } | null>(null);
  if (resultItemId !== itemId) {
    setResultItemId(itemId);
    setResult(null);
  }
  const [suggestions, setSuggestions] = useState<GroupSuggestion[]>([]);
  const refresh = () => {
    setRevision((current) => current + 1);
    window.dispatchEvent(new Event('stockbot:item-changed'));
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
  const item: InventoryItem | null = data && itemId ? {
    item: { id: itemId, productId: data.product.id, product: data.product, userId: '', targetQuantity: null, createdAt: data.product.createdAt },
    instanceCount: data.history.onHand,
    nearExpiryCount: data.instances.filter((instance) => instance.expiryStatus === 'near_expiry').length,
    expiredCount: data.instances.filter((instance) => instance.expiryStatus === 'expired').length,
    needsAttention: false,
  } : null;
  const child = itemId ? state?.overlay ?? null : null;
  return <>
    <ItemDetailSheet
      itemId={itemId} item={item} hand={item ? itemHand(item) : ''}
      loading={itemId !== null && !current} loadError={current?.error ?? ''}
      offlineWithData={false} knownAt="" groupName={data?.group?.name ?? null} groupId={data?.group?.id ?? null}
      restockItem={data?.restock ?? null} section={state?.section ?? null} child={child}
      onClose={close} onEditTarget={() => openChild('target')}
      onUseBroader={data?.restock?.useAction && itemId ? () => { void clearItemTarget(itemId).then(refresh); } : undefined}
      onOpenCategory={(id) => { void navigate(`/inventory/categories/${id}`); }}
      onAddCategory={data?.restock && itemId ? () => {
        const next = data.categories.find((category) => !data.restock?.categories.some((member) => member.id === category.id));
        if (next) void addItemCategory(itemId, next.id).then(refresh);
      } : undefined}
      onRemoveCategory={(id) => { if (itemId) void removeItemCategory(itemId, id).then(refresh); }}
      onAddToGroup={() => openChild('group')} onHandChange={refresh} onQuietSaved={refresh}
    />
    {data && child === 'group' && <AddToGroupSheet opened productId={data.product.id} productName={data.product.name}
      fromGroupId={data.group?.id} groups={data.groups} suggestions={suggestions}
      onClose={close} onChanged={() => { close(); refresh(); }} />}
    <TargetEditor opened={child === 'target'} sessionId={itemId ?? ''} title={`Restock target for ${data?.product.name ?? ''}`}
      initial={data?.restock?.target} onClose={close} onSave={async (target) => { if (itemId) { await setItemTarget(itemId, target); refresh(); } }} />
  </>;
}
