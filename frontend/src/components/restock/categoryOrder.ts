import type { CategorySummary } from '../../restock/types';

/** Categories with items first, in their current order; empty ones follow and are collapsed unless all are empty. */
export function splitCategories(categories: CategorySummary[]): { shown: CategorySummary[]; empty: CategorySummary[] } {
  const filled = categories.filter((category) => category.items > 0);
  if (filled.length === 0) return { shown: categories, empty: [] };
  return { shown: filled, empty: categories.filter((category) => category.items === 0) };
}

export function categoryMeta(category: CategorySummary, ownTargetsText: (count: number) => string): string {
  const items = `${category.items} ${category.items === 1 ? 'item' : 'items'}`;
  return category.ownTargets > 0 ? `${items} · ${ownTargetsText(category.ownTargets)}` : items;
}
