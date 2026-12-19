import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ShoppingListGroupMember } from '@stockbot/shared/types';
import { TripBuyPicker } from './TripBuyPicker';
import { TRIP_BUY_SWAP_ERROR } from './tripBuyCopy';
import { lastBoughtDiffers, pickDifferentiatorField } from './tripBuyDifferentiator';

const wrap = (ui: ReactNode) => render(ui);

const members: ShoppingListGroupMember[] = [
  {
    itemId: 'item-a',
    productId: 'prod-a',
    name: 'KROGER CUT GREEN BEANS',
    netAmount: 14.5,
    netUnit: 'oz',
    onHand: 3,
    lastStockedAt: '2026-01-01T00:00:00Z',
  },
  {
    itemId: 'item-b',
    productId: 'prod-b',
    name: 'Kroger Cut Green Beans',
    netAmount: 8,
    netUnit: 'oz',
    onHand: 1,
    lastStockedAt: '2026-02-01T00:00:00Z',
  },
];

describe('TripBuyPicker', () => {
  it('marks only the usual member with a Usual pill', () => {
    wrap(<TripBuyPicker members={members} selectedItemId="item-a" usualItemId="item-b" onSelect={() => {}} />);
    expect(screen.getAllByText('Usual')).toHaveLength(1);
    expect(screen.getByRole('radio', { name: /8 oz/ }).closest('label')).toHaveTextContent('Usual');
  });

  it('shows no Usual pill when the usual member is unknown', () => {
    wrap(<TripBuyPicker members={members} selectedItemId="item-a" onSelect={() => {}} />);
    expect(screen.queryByText('Usual')).not.toBeInTheDocument();
  });

  it('announces one group for the trip-buy label and no nested radiogroup', () => {
    wrap(
      <TripBuyPicker members={members} selectedItemId="item-a" onSelect={() => {}} />,
    );
    expect(screen.getAllByRole('group', { name: 'This trip, buy' })).toHaveLength(1);
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('exposes fieldset group labels with one differentiator and decorative photos', () => {
    wrap(
      <TripBuyPicker members={members} selectedItemId="item-a" onSelect={() => {}} />,
    );
    expect(screen.getAllByRole('group', { name: 'This trip, buy' })).toHaveLength(1);
    expect(screen.getByRole('radio', { name: 'Kroger Cut Green Beans, 14.5 oz' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Kroger Cut Green Beans, 8 oz' })).not.toBeChecked();
    expect(screen.getByText('3 on hand')).toBeInTheDocument();
    expect(screen.getByText('1 on hand')).toBeInTheDocument();
    expect(screen.queryByText(/Bought /)).not.toBeInTheDocument();
  });

  it('hides the legend visually but keeps it as the accessible name', () => {
    const { container } = wrap(
      <TripBuyPicker members={members} selectedItemId="item-a" onSelect={() => {}} />,
    );
    expect(container.querySelector('legend')).toHaveClass('trip-buy-picker__legend');
  });

  it('shows each tile with its on-hand count and the danger state when none are on hand', () => {
    const stocked: ShoppingListGroupMember[] = [
      { ...members[0]!, name: 'Rolled oats', onHand: 0 },
      { ...members[1]!, name: 'Steel cut oats', onHand: 2 },
    ];
    wrap(<TripBuyPicker members={stocked} selectedItemId="item-a" onSelect={() => {}} />);
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByText('0 on hand')).toHaveClass('stock-note--out');
    expect(screen.getByText('2 on hand')).not.toHaveClass('stock-note--out');
  });

  it('tells apart members with identical names by their differentiator', () => {
    const twins: ShoppingListGroupMember[] = [
      { ...members[0]!, name: 'Original non-dairy coffee creamer', netAmount: 32, netUnit: 'oz' },
      { ...members[1]!, name: 'Original non-dairy coffee creamer', netAmount: 16, netUnit: 'oz' },
    ];
    wrap(<TripBuyPicker members={twins} selectedItemId="item-a" onSelect={() => {}} />);
    expect(screen.getByRole('radio', { name: 'Original non-dairy coffee creamer, 32 oz' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Original non-dairy coffee creamer, 16 oz' })).toBeInTheDocument();
  });

  it('shows inline swap error with alert role', () => {
    wrap(
      <TripBuyPicker
        members={members}
        selectedItemId="item-a"
        errorMessage={TRIP_BUY_SWAP_ERROR}
        onSelect={() => {}}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(TRIP_BUY_SWAP_ERROR);
  });

  it('uses decorative alt on option photos when imageUrl is present', () => {
    const withPhotos: ShoppingListGroupMember[] = [
      { ...members[0]!, imageUrl: 'https://example.test/664-a.jpg' },
      { ...members[1]!, imageUrl: 'https://example.test/664-b.jpg' },
    ];
    const { container } = wrap(<TripBuyPicker members={withPhotos} selectedItemId="item-a" onSelect={() => {}} />);
    const imgs = [...container.querySelectorAll('img')];
    expect(imgs.length).toBe(2);
    expect(imgs.every((img) => img.getAttribute('alt') === '')).toBe(true);
    expect(screen.queryByText('14.5 oz')).not.toBeInTheDocument();
  });

  it('retries the image when the same item gets a new imageUrl after a load failure', () => {
    const sharedUrl = 'https://example.test/shared.jpg';
    const withBroken: ShoppingListGroupMember[] = [
      { ...members[0]!, imageUrl: sharedUrl },
      { ...members[1]!, imageUrl: sharedUrl },
    ];
    const { container, rerender } = render(
      <TripBuyPicker members={withBroken} selectedItemId="item-a" onSelect={() => {}} />,
    );
    const brokenOption = () => container.querySelector('label[for$="-item-a"]') as HTMLElement;
    const photo = () => brokenOption()?.querySelector('.shelf-photo');
    const imgs = container.querySelectorAll('img');
    fireEvent.error(imgs[0]!);
    fireEvent.error(imgs[1]!);
    expect(photo()?.querySelector('img')).toBeNull();
    expect(photo()?.querySelector('.shelf-photo-fallback')).toBeTruthy();
    expect(within(brokenOption()).getByText('14.5 oz')).toBeInTheDocument();
    rerender(
      <TripBuyPicker
        members={[
          { ...members[0]!, imageUrl: 'https://example.test/fixed.jpg' },
          { ...members[1]!, imageUrl: sharedUrl },
        ]}
        selectedItemId="item-a"
        onSelect={() => {}}
      />,
    );
    const newImg = photo()?.querySelector('img');
    expect(newImg).not.toBeNull();
    expect(newImg).toHaveAttribute('src', 'https://example.test/fixed.jpg');
    expect(photo()?.querySelector('.shelf-photo-fallback')).toBeNull();
    expect(within(brokenOption()).queryByText('14.5 oz')).not.toBeInTheDocument();
  });

  it('replaces a failed image with a fallback tile and no error text', () => {
    const withPhoto: ShoppingListGroupMember[] = [
      { ...members[0]!, imageUrl: 'https://example.test/broken.jpg' },
      {
        itemId: 'item-c',
        productId: 'prod-c',
        name: 'Other Beans',
        imageUrl: 'https://example.test/other.jpg',
        onHand: 0,
      },
    ];
    const { container } = wrap(<TripBuyPicker members={withPhoto} selectedItemId="item-a" onSelect={() => {}} />);
    const brokenOption = container.querySelector('label[for$="-item-a"] .shelf-photo');
    const img = brokenOption?.querySelector('img');
    expect(img).not.toBeNull();
    fireEvent.error(img!);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(brokenOption?.querySelector('img')).toBeNull();
    expect(brokenOption?.querySelector('.shelf-photo-fallback')).toBeTruthy();
  });

  it('calls onSelect when another option is chosen', async () => {
    const onSelect = vi.fn();
    wrap(<TripBuyPicker members={members} selectedItemId="item-a" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Kroger Cut Green Beans, 8 oz' }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith('item-b'));
  });

  it('leads each no-image option with a 48×48 fallback tile before the name', () => {
    const { container } = wrap(
      <TripBuyPicker members={members} selectedItemId="item-a" onSelect={() => {}} />,
    );
    const options = container.querySelectorAll('.trip-buy-picker__option');
    expect(options.length).toBe(2);
    for (const option of options) {
      const photo = option.querySelector('.shelf-photo');
      expect(photo?.querySelector('.shelf-photo-fallback')).toBeTruthy();
      const fallback = option.querySelector('.shelf-photo-fallback');
      expect(fallback).toBeTruthy();
      expect(option.querySelector('.shelf-photo-fallback')?.compareDocumentPosition(option.querySelector('.trip-buy-picker__name')!))
        .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
  });

  it('does not call onSelect while busy', () => {
    const onSelect = vi.fn();
    wrap(<TripBuyPicker members={members} selectedItemId="item-a" busy onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Kroger Cut Green Beans, 8 oz' }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('sets aria-busy on the fieldset while saving', () => {
    const { container } = wrap(
      <TripBuyPicker members={members} selectedItemId="item-a" busy onSelect={() => {}} />,
    );
    expect(container.querySelector('fieldset')).toHaveAttribute('aria-busy', 'true');
  });

  it('arrow keys move focus without selecting; Enter selects', () => {
    const onSelect = vi.fn();
    const { container } = wrap(
      <TripBuyPicker members={members} selectedItemId="item-a" onSelect={onSelect} />,
    );
    const first = screen.getByRole('radio', { name: 'Kroger Cut Green Beans, 14.5 oz' });
    const second = screen.getByRole('radio', { name: 'Kroger Cut Green Beans, 8 oz' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(second).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(second, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('item-b');
    expect(container.querySelectorAll('.trip-buy-picker__diff')).toHaveLength(2);
  });

  it('shows size differentiators after both images fail to load', () => {
    const withUrls: ShoppingListGroupMember[] = [
      { ...members[0]!, imageUrl: 'https://example.test/a.jpg' },
      { ...members[1]!, imageUrl: 'https://example.test/b.jpg' },
    ];
    const { container } = wrap(
      <TripBuyPicker members={withUrls} selectedItemId="item-a" onSelect={() => {}} />,
    );
    expect(screen.getAllByRole('radio', { name: 'Kroger Cut Green Beans' })).toHaveLength(2);
    const imgs = container.querySelectorAll('img');
    fireEvent.error(imgs[0]!);
    fireEvent.error(imgs[1]!);
    expect(screen.getByRole('radio', { name: 'Kroger Cut Green Beans, 14.5 oz' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Kroger Cut Green Beans, 8 oz' })).toBeInTheDocument();
  });

  it('never shows 0 on hand when onHand is missing on a member', () => {
    const colliding: ShoppingListGroupMember[] = [
      { itemId: 'a', productId: 'p-a', name: 'SAME', onHand: 0 },
      { itemId: 'b', productId: 'p-b', name: 'same' } as ShoppingListGroupMember,
    ];
    const { container } = wrap(
      <TripBuyPicker members={colliding} selectedItemId="item-a" onSelect={() => {}} />,
    );
    const picker = container.querySelector('.trip-buy-picker');
    expect(picker).toBeTruthy();
    const missing = screen.getByDisplayValue('b').closest('.trip-buy-picker__option') as HTMLElement;
    expect(within(missing).queryByText(/on hand/)).not.toBeInTheDocument();
    expect(missing.textContent).not.toMatch(/(?<![\d.])\b0\b(?![\d.])/);
  });

  it('shows on-hand differentiators for three colliding members when one onHand is omitted', () => {
    const membersThree: ShoppingListGroupMember[] = [
      {
        itemId: 'on-a',
        productId: 'p-on-a',
        name: 'Colliding Pantry Item',
        imageUrl: 'https://example.test/664-sdet-onhand.jpg',
        onHand: 2,
      },
      {
        itemId: 'on-b',
        productId: 'p-on-b',
        name: 'colliding pantry item',
        imageUrl: 'https://example.test/664-sdet-onhand.jpg',
        onHand: 5,
      },
      {
        itemId: 'on-c',
        productId: 'p-on-c',
        name: 'COLLIDING PANTRY ITEM',
        imageUrl: 'https://example.test/664-sdet-onhand.jpg',
      } as ShoppingListGroupMember,
    ];
    expect(pickDifferentiatorField(membersThree)).toBe('onHand');
    wrap(<TripBuyPicker members={membersThree} selectedItemId="on-a" onSelect={() => {}} />);
    expect(screen.getByText('2 on hand')).toBeInTheDocument();
    expect(screen.getByText('5 on hand')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Colliding Pantry Item, 2 on hand' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Colliding Pantry Item, 5 on hand' })).toBeInTheDocument();
    const omittedOption = screen.getByDisplayValue('on-c').closest('.trip-buy-picker__option');
    expect(omittedOption).toBeTruthy();
    const omittedCopy = within(omittedOption as HTMLElement);
    expect(omittedCopy.queryByText('0 on hand')).not.toBeInTheDocument();
    expect((omittedOption as HTMLElement).textContent).not.toMatch(/(?<![\d.])\b0\b(?![\d.])/);
    expect(screen.getByRole('radio', { name: 'Colliding Pantry Item' })).toBeInTheDocument();
  });

  it('picks last bought when the UTC calendar day matches but Denver days differ', () => {
    const sameUtcDayDenverSplit: ShoppingListGroupMember[] = [
      {
        itemId: 'lb-a',
        productId: 'p-lb-a',
        name: 'Shared Shelf Item',
        imageUrl: 'https://example.test/664-sdet-lb.jpg',
        onHand: 0,
        lastStockedAt: '2026-11-14T06:00:00Z',
      },
      {
        itemId: 'lb-b',
        productId: 'p-lb-b',
        name: 'shared shelf item',
        imageUrl: 'https://example.test/664-sdet-lb.jpg',
        onHand: 0,
        lastStockedAt: '2026-11-14T20:00:00Z',
      },
    ];
    expect(lastBoughtDiffers(sameUtcDayDenverSplit)).toBe(true);
    expect(pickDifferentiatorField(sameUtcDayDenverSplit)).toBe('lastBought');
    wrap(<TripBuyPicker members={sameUtcDayDenverSplit} selectedItemId="lb-a" onSelect={() => {}} />);
    expect(screen.getByRole('radio', { name: 'Shared Shelf Item, Bought Nov 13' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Shared Shelf Item, Bought Nov 14' })).toBeInTheDocument();
  });
});