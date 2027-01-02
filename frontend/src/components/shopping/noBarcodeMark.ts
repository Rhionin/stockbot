import { getProduct, updateProduct } from '../../api/client';

/**
 * Same save as the "Doesn't have a barcode" switch on the item: the product keeps its
 * name, category and unit, and only the no-barcode mark changes.
 */
export async function saveNoBarcode(productId: string, noBarcode: boolean): Promise<void> {
  const product = await getProduct(productId);
  await updateProduct(productId, {
    name: product.name,
    category: product.category,
    unitOfMeasure: product.unitOfMeasure,
    noBarcode,
  });
}
