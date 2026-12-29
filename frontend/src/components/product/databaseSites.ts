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

/** Where each Facts database accepts edits and photos from the device. */
const WRITE_BASES: Record<ExternalSource, string> = {
  openfoodfacts: 'https://world.openfoodfacts.org',
  openproductsfacts: 'https://world.openproductsfacts.org',
  openbeautyfacts: 'https://world.openbeautyfacts.org',
  openpetfoodfacts: 'https://world.openpetfoodfacts.org',
};

/** Where each database's account sign-up page lives. */
export function signUpUrl(source: ExternalSource): string {
  return `${WRITE_BASES[source]}/cgi/user.pl`;
}

/** Where each database publishes its terms of use, including the open licences. */
export function termsUrl(source: ExternalSource): string {
  return `${WRITE_BASES[source]}/terms-of-use`;
}

/**
 * The write host for a database. `VITE_OFF_BASE_OVERRIDE` points every database
 * at one host (the staging site) for tests; leave it unset in production builds.
 */
export function writeBase(source: ExternalSource): string {
  const override = import.meta.env.VITE_OFF_BASE_OVERRIDE;
  if (override !== undefined && override !== '') return override.replace(/\/+$/, '');
  return WRITE_BASES[source];
}
