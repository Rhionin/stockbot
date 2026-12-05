import { getItemHistory, getProduct, getRestock, listGroups, listItemInstances } from '../../api/client';
import type { HistoryView, ItemInstanceWithStatus, ProductDetail, ProductGroup } from '@stockbot/shared/types';
import type { CategorySummary, RestockItem } from '../../restock/types';

export interface ItemDetailData {
  history: HistoryView;
  product: ProductDetail;
  instances: ItemInstanceWithStatus[];
  group: ProductGroup | null;
  groups: ProductGroup[];
  restock: RestockItem | null;
  categories: CategorySummary[];
}

/** The scoped history read establishes the item before any product data is requested. */
export async function loadItemDetail(itemId: string): Promise<ItemDetailData> {
  const history = await getItemHistory(itemId);
  if (history.kind !== 'product' || !history.productId) throw new Error('Invalid item history response');
  const [product, instances, groups, restock] = await Promise.all([
    getProduct(history.productId),
    listItemInstances(itemId),
    listGroups(),
    history.shelved ? Promise.resolve(null) : getRestock(),
  ]);
  return {
    history,
    product,
    instances,
    group: groups.find((group) => group.members.some((member) => member.productId === history.productId)) ?? null,
    groups,
    restock: restock?.items.find((item) => item.itemId === itemId) ?? null,
    categories: restock?.categories ?? [],
  };
}
