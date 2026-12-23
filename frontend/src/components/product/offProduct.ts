import type { Product } from '@stockbot/shared/types';

export type OffProduct = Pick<Product, 'source' | 'externalSource' | 'imageUrl'>;

/** Whether to show the row, and which barcode it links with. */
export function openFoodFactsBarcode(product: OffProduct, barcodes: string[] | null): string | null {
  if (product.source !== 'external' && product.source !== 'user') return null;
  const [first] = barcodes ?? [];
  return first === undefined || first === '' ? null : first;
}
