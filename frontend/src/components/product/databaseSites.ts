import type { ExternalSource } from '@stockbot/shared/types';

/** Where each Facts database shows (or offers to add) a product by barcode. */
const PRODUCT_PAGE_BASES: Record<ExternalSource, string> = {
  openfoodfacts: 'https://world.openfoodfacts.org/product/',
  openproductsfacts: 'https://world.openproductsfacts.org/product/',
  openbeautyfacts: 'https://world.openbeautyfacts.org/product/',
  openpetfoodfacts: 'https://world.openpetfoodfacts.org/product/',
};

export function productPageUrl(source: ExternalSource, barcode: string): string {
  return `${PRODUCT_PAGE_BASES[source]}${encodeURIComponent(barcode)}`;
}

/** The host to name in "Opens <site>". */
export function siteHost(source: ExternalSource): string {
  return new URL(PRODUCT_PAGE_BASES[source]).host;
}
