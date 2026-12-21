import type { RowNote } from './shelf';

/**
 * The reserved second line of a shelf row. It always renders, empty or not,
 * so every row keeps the same height.
 */
export function ShelfNote({ note }: { note: RowNote }) {
  return (
    <p className={note.warn ? 'shelf-note is-warn' : 'shelf-note'} data-testid="shelf-note" title={note.text === '' ? undefined : note.text}>
      {note.text}
    </p>
  );
}

export function ShelfQuantity({ value, caption }: { value: string; caption?: string }) {
  return (
    <p className="shelf-qty" data-testid="shelf-qty">
      <span>{value}</span>
      {caption && <small>{caption}</small>}
    </p>
  );
}
