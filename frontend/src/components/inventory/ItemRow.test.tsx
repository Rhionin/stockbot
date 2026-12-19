import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ItemRow, type ItemRowProps } from './ItemRow';
import type { InventoryItem } from '@stockbot/shared/types';

const inventoryItem: InventoryItem = {
  item: {
    id: 'item-1',
    userId: 'user-1',
    productId: 'product-1',
    product: {
      id: 'product-1',
      name: 'Milk',
      category: 'Dairy',
      unitOfMeasure: 'carton',
    },
    targetQuantity: null,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 3,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
};

const renderRow = (props: Partial<ItemRowProps> = {}) => render(
  <ItemRow inventoryItem={inventoryItem} onOpen={vi.fn()} {...props} />,
);

const withProduct = (product: Partial<InventoryItem['item']['product']> & { netAmount?: number; netUnit?: 'oz' | 'fl oz' }): InventoryItem => ({
  ...inventoryItem,
  item: {
    ...inventoryItem.item,
    product: { ...inventoryItem.item.product, ...product },
  },
});

const note = () => document.querySelector('.shelf-note');
const quantity = () => document.querySelector('.shelf-qty');

describe('ItemRow', () => {
  it('colors a stocked row full and an empty row out', () => {
    const { rerender } = renderRow();
    expect(document.querySelector('.shelf-row')).toHaveAttribute('data-stock', 'full');

    rerender(<ItemRow inventoryItem={{ ...inventoryItem, instanceCount: 0 }} onOpen={vi.fn()} />);
    expect(document.querySelector('.shelf-row')).toHaveAttribute('data-stock', 'out');
  });

  it('shows the on-hand count as packages in its own unit, and Out when empty', () => {
    const { rerender } = renderRow();
    expect(quantity()).toHaveTextContent('3 cartons');

    rerender(<ItemRow inventoryItem={{ ...inventoryItem, instanceCount: 1 }} onOpen={vi.fn()} />);
    expect(quantity()).toHaveTextContent('1 carton');

    rerender(<ItemRow inventoryItem={{ ...inventoryItem, instanceCount: 0 }} onOpen={vi.fn()} />);
    expect(quantity()).toHaveTextContent('Out');
  });

  it('omits the Open Food Facts source label', () => {
    renderRow({ inventoryItem: withProduct({ externalSource: 'openfoodfacts' }) });

    expect(screen.queryByText('Open Food Facts')).not.toBeInTheDocument();
  });

  it('keeps package size on the note line, apart from the count', () => {
    renderRow({ inventoryItem: { ...withProduct({ unitOfMeasure: 'can', netAmount: 15, netUnit: 'oz' }), instanceCount: 2 } });

    expect(note()).toHaveTextContent('15 oz can');
    expect(quantity()).toHaveTextContent('2 cans');
  });

  it('reserves an empty note line when there is nothing to qualify the name', () => {
    renderRow();

    expect(note()).toBeInTheDocument();
    expect(note()).toHaveTextContent('');
  });

  it('shows Not restocked as a quiet exception, ahead of the package size', () => {
    renderRow({ inventoryItem: withProduct({ netAmount: 15, netUnit: 'oz' }), notRestocked: true });

    expect(note()).toHaveTextContent('Not restocked');
    expect(note()).not.toHaveClass('is-warn');
  });

  it('puts recorded expiry warnings, in words, on the note line ahead of everything else', () => {
    renderRow({ inventoryItem: { ...inventoryItem, nearExpiryCount: 2, expiredCount: 1 }, notRestocked: true });

    expect(note()).toHaveTextContent('1 expired · 2 near expiry');
    expect(note()).toHaveClass('is-warn');
  });

  it('leaves category, source, history, suggestion and the actions menu out of the row', () => {
    renderRow({ inventoryItem: withProduct({ externalSource: 'openfoodfacts' }) });

    expect(screen.queryByText('Dairy')).not.toBeInTheDocument();
    expect(screen.queryByText('Open Food Facts')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'History' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /suggested group/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actions for Milk' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('keeps the full name in the link label and the heading when the name is long', () => {
    const name = 'Crushed pineapple in unsweetened pineapple juice';
    renderRow({ inventoryItem: withProduct({ name }) });

    expect(screen.getByRole('button', { name: `Details for ${name}` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name })).toHaveAttribute('title', name);
  });

  it('spec 01: names the row Details for the product and opens the pane', () => {
    const onOpen = vi.fn();
    renderRow({ onOpen });
    const opener = screen.getByRole('button', { name: 'Details for Milk' });
    expect(opener).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(opener);
    expect(onOpen).toHaveBeenCalledWith();
  });

  it('opens the item when the non-interactive part of its row is tapped', () => {
    const onOpen = vi.fn();
    renderRow({ onOpen });
    fireEvent.click(screen.getByRole('article'));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('spec 03: a checkbox click does not open the pane', () => {
    const onOpen = vi.fn();
    const onChecked = vi.fn();
    renderRow({ onOpen, selecting: true, checked: false, onChecked });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Milk' }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(onChecked).toHaveBeenCalledWith(true);
  });

  it('spec 04: a 500ms long-press starts select mode and the following click does not open the pane', () => {
    vi.useFakeTimers();
    try {
      const onOpen = vi.fn();
      const onLongPress = vi.fn();
      renderRow({ onOpen, onLongPress });
      const article = screen.getByRole('article');
      fireEvent.pointerDown(article);
      vi.advanceTimersByTime(499);
      expect(onLongPress).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onLongPress).toHaveBeenCalledTimes(1);
      fireEvent.click(within(article).getByRole('button', { name: 'Details for Milk' }));
      expect(onOpen).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('spec D2: Enter and Space on the open control open the pane', () => {
    const onOpen = vi.fn();
    renderRow({ onOpen });
    const opener = screen.getByRole('button', { name: 'Details for Milk' });
    fireEvent.keyDown(opener, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(opener, { key: ' ' });
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('spec 05: in select mode a body tap toggles the checkbox and does not open the pane', () => {
    const onOpen = vi.fn();
    const onChecked = vi.fn();
    renderRow({ onOpen, selecting: true, checked: false, onChecked });
    fireEvent.click(screen.getByRole('button', { name: 'Details for Milk' }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(onChecked).toHaveBeenCalledWith(true);
  });
});
