import { ProductPhoto } from '../inventory/ProductPhoto';

/** Decorative picture at the left of a list row; shoppingRow.css hides it below 480px of row width. */
export const ShoppingRowThumb = ({ src, name }: { src?: string; name: string }) => (
  <span className="shopping-row__thumb" data-ui="shopping-row-thumb" aria-hidden="true">
    <ProductPhoto src={src} name={name} decorative />
  </span>
);
