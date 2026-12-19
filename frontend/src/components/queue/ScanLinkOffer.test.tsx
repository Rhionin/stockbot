import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ScanLinkOffer, type ScanLinkOfferProps } from './ScanLinkOffer';

vi.mock('./LinkProductSearch', () => ({
  LinkProductSearch: () => <input aria-label="Search products" />,
}));

const suggestion = {
  itemId: 'item-1',
  productId: 'prod-1',
  name: 'Sour cream',
  onHand: 2,
};

const renderOffer = (props: Partial<ScanLinkOfferProps> = {}) => {
  const handlers = { onLink: vi.fn(), onAddNew: vi.fn(), onDismiss: vi.fn(), onNewItemNameChange: vi.fn() };
  render(
    <ScanLinkOffer
      entryId="e1"
      suggestions={[suggestion]}
      hideEmptyMatch={false}
      busy={false}
      householdReload={0}
      excludedProductId=""
      canAddNew
      newItemName="Sour cream"
      {...handlers}
      {...props}
    />,
  );
  return handlers;
};

describe('ScanLinkOffer for a stock-out', () => {
  it('leads with the name field and an enabled add button, with no link options', () => {
    renderOffer();
    expect(screen.getByRole('region', { name: 'New item' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Product name' })).toHaveValue('Sour cream');
    expect(screen.getByRole('button', { name: 'Add as a new item' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /^Link / })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Search products')).not.toBeInTheDocument();
    expect(screen.queryByText('No close match found.')).not.toBeInTheDocument();
  });

  it('adds the item from the button and from Enter in the name field', () => {
    const { onAddNew } = renderOffer();
    fireEvent.click(screen.getByRole('button', { name: 'Add as a new item' }));
    expect(onAddNew).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Product name' }), { key: 'Enter' });
    expect(onAddNew).toHaveBeenCalledTimes(2);
  });

  it('keeps the button disabled and ignores Enter while the name is blank', () => {
    const { onAddNew } = renderOffer({ newItemName: '  ' });
    expect(screen.getByRole('button', { name: 'Add as a new item' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Product name' }), { key: 'Enter' });
    expect(onAddNew).not.toHaveBeenCalled();
  });

  it('reveals suggestions behind "It\'s an item I already have" and links one', () => {
    const { onLink } = renderOffer();
    fireEvent.click(screen.getByRole('button', { name: "It's an item I already have" }));
    expect(screen.getByLabelText('Search products')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Link Sour cream' }));
    expect(onLink).toHaveBeenCalledWith('prod-1', 'Sour cream');

    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByRole('button', { name: /^Link / })).not.toBeInTheDocument();
  });

  it('dismisses without adding or linking', () => {
    const { onDismiss, onAddNew, onLink } = renderOffer();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalled();
    expect(onAddNew).not.toHaveBeenCalled();
    expect(onLink).not.toHaveBeenCalled();
  });
});

describe('ScanLinkOffer outside stock-outs', () => {
  it('shows suggestions and search straight away with no add field', () => {
    renderOffer({ canAddNew: false });
    expect(screen.getByRole('region', { name: 'Which item is this?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Link Sour cream' })).toBeInTheDocument();
    expect(screen.getByLabelText('Search products')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Product name' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "It's an item I already have" })).not.toBeInTheDocument();
  });
});
