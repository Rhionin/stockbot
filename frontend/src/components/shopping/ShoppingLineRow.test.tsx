import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { pressMenuItem } from '../../test/menuAction';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShoppingListEntry } from '@stockbot/shared/types';
import { PaneHost } from '../inventory/PaneHost';
import { shoppingListEntry } from '../../testFixtures/wire';
import { ShoppingLineRow, type ShoppingLineRowProps } from './ShoppingLineRow';
import { mockPhoneLayout } from '../../test/phoneLayout';

const baseEntry = (fields: Partial<ShoppingListEntry> = {}) => shoppingListEntry({
  id: 'line-1',
  itemId: 'oats',
  quantity: 2,
  source: 'auto',
  purchasedAt: null,
  ...fields,
});

const Url = () => {
  const location = useLocation();
  return <output data-testid="url">{location.pathname}{location.search}</output>;
};

const openedItem = () => new URLSearchParams(screen.getByTestId('url').textContent.replace(/^[^?]*/, '')).get('item');

const renderRow = (entry: ShoppingListEntry, props: Partial<ShoppingLineRowProps> = {}) => render(
  <MemoryRouter initialEntries={['/shopping']}>
    <PaneHost>
    <Url />
    <ShoppingLineRow
      entry={entry}
      productName="Rolled oats"
      unit="bags"
      restock={null}
      groups={[]}
      sentNote=""
      canEditAmount
      showInlineSkip={false}
      hasRestockRow={false}
      swapBusy={false}
      nudge={{ onDontRestock: vi.fn() }}
      onAdjust={vi.fn()}
      onSwap={vi.fn()}
      onChangeTarget={vi.fn()}
      onDontRestock={vi.fn()}
      onDontRestockCategory={vi.fn()}
      onNoteSale={vi.fn()}
      onRemove={vi.fn()}
      {...props}
    />
    </PaneHost>
  </MemoryRouter>,
);

describe('ShoppingLineRow meta line', () => {
  it('flags nothing on hand as the danger state and says what was used', () => {
    renderRow(baseEntry({ basis: { mode: 'replenish', instanceCount: 0, consumedUnits: 2, requested: 2, targetQuantity: 4 } }));
    const onHand = screen.getByText('0 on hand');
    expect(onHand).toHaveAttribute('data-stock-state', 'out');
    expect(onHand.closest('[data-ui~="shopping-row-meta"]')).toHaveTextContent('0 on hand · used 2');
  });

  it('never shows the server note prose, only a sale chip', () => {
    renderRow(baseEntry({
      note: 'about 3 a month, so 6 for 2 months. 88.5 oz toward 124.1 oz. The last one used up was Plain.',
      basis: { mode: 'replenish', instanceCount: 0, consumedUnits: 2, requested: 2 },
    }));
    expect(screen.queryByText(/a month, so/)).not.toBeInTheDocument();
    expect(screen.queryByText(/oz toward/)).not.toBeInTheDocument();
    expect(screen.queryByText(/The last one used up/)).not.toBeInTheDocument();
  });

  it('shows the sale chip after the meta', () => {
    renderRow(baseEntry({ note: 'On sale $8.99', basis: { mode: 'target', instanceCount: 4, consumedUnits: 0, requested: 1, targetQuantity: 4 } }));
    expect(screen.getByText('On sale $8.99')).toBeInTheDocument();
  });

  it('flags some on hand below target as the warning state and says what it keeps', () => {
    renderRow(baseEntry({ basis: { mode: 'target', instanceCount: 2, consumedUnits: 0, requested: 2, targetQuantity: 4 } }));
    expect(screen.getByText('2 on hand')).toHaveAttribute('data-stock-state', 'low');
    expect(screen.getByText(/keeping 4/)).toBeInTheDocument();
    expect(screen.queryByText(/used/)).not.toBeInTheDocument();
  });

  it('leaves at or above target in the plain state', () => {
    renderRow(baseEntry({ basis: { mode: 'target', instanceCount: 4, consumedUnits: 0, requested: 1, targetQuantity: 4 } }));
    expect(screen.getByText('4 on hand')).toHaveAttribute('data-stock-state', 'full');
  });

  it('replaces the meta with the sent note on sent lines', () => {
    renderRow(baseEntry({ basis: { mode: 'target', instanceCount: 4, consumedUnits: 0, requested: 1, targetQuantity: 4 } }), { sentNote: 'Sent 2 on Monday' });
    expect(screen.getByText('Sent 2 on Monday')).toBeInTheDocument();
    expect(screen.queryByText('4 on hand')).not.toBeInTheDocument();
  });

  it('shows no restock source, rule badge or inventory hint', () => {
    renderRow(baseEntry({ id: '' }), { canEditAmount: false });
    expect(screen.queryByText(/household default/)).not.toBeInTheDocument();
    expect(screen.queryByText('Updates when inventory changes')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Amount for Rolled oats' })).toHaveTextContent('2 bags');
  });
});

describe('ShoppingLineRow opens the item', () => {
  it('opens the item details when the name is tapped', () => {
    renderRow(baseEntry());
    fireEvent.click(screen.getByRole('link', { name: 'Details for Rolled oats' }));
    expect(openedItem()).toBe('oats');
  });

  it('opens the item details when the rest of the row is tapped', () => {
    renderRow(baseEntry({ basis: { mode: 'target', instanceCount: 0, consumedUnits: 2, requested: 2, targetQuantity: 2 } }));
    fireEvent.click(screen.getByText('0 on hand'));
    expect(openedItem()).toBe('oats');
  });

  it('leaves the details closed when a control on the row is used', async () => {
    const onBought = vi.fn();
    renderRow(baseEntry(), { onBought });
    fireEvent.click(screen.getByRole('button', { name: 'Mark Rolled oats bought' }));
    expect(onBought).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Rolled oats' }));
    await screen.findByRole('menuitem', { name: 'Open item' });
    expect(openedItem()).toBeNull();
  });

  it('opens the chosen member of a group row', () => {
    renderRow(baseEntry({
      itemId: 'skippy',
      group: { id: 'pb', name: 'Peanut butter', rule: 'favorite', ruleConfirmed: true, members: [
        { itemId: 'jif', productId: 'p1', name: 'Peanut butter, creamy', onHand: 1 },
        { itemId: 'skippy', productId: 'p2', name: 'Peanut butter, crunchy', onHand: 0 },
      ] },
    }));
    fireEvent.click(screen.getByRole('link', { name: 'Details for Peanut butter, crunchy' }));
    expect(openedItem()).toBe('skippy');
  });

  it('still opens the item from the row menu', async () => {
    renderRow(baseEntry());
    screen.getByRole('button', { name: 'Actions for Rolled oats' }).click();
    await screen.findByRole('menuitem', { name: 'Open item' });
    await pressMenuItem('Open item');
    expect(openedItem()).toBe('oats');
  });
});

describe('ShoppingLineRow group', () => {
  const group = (ruleConfirmed: boolean, members = [
    { itemId: 'jif', productId: 'p1', name: 'Peanut butter, creamy', onHand: 1 },
    { itemId: 'skippy', productId: 'p2', name: 'Peanut butter, crunchy', onHand: 0 },
  ], usualItemId?: string) => baseEntry({
    itemId: 'jif',
    note: 'The last one used up was Skippy.',
    touched: true,
    edited: { actorUserId: 'u1', actorDisplayName: 'CJ', at: null },
    basis: { mode: 'target', instanceCount: 1, consumedUnits: 0, requested: 1, targetQuantity: 2 },
    group: { id: 'pb', name: 'Peanut butter', rule: 'favorite', ruleConfirmed, members, usualItemId },
  });

  it('names the chosen member and puts the group name in the meta', () => {
    renderRow(group(true));
    expect(screen.getByText('Peanut butter, creamy')).toBeInTheDocument();
    expect(screen.getByText('Peanut butter')).toBeInTheDocument();
    expect(document.querySelector('[data-ui~="shopping-row-meta"]')).toHaveTextContent('1 on hand · keeping 2 · Peanut butter');
    expect(screen.queryByText('Changed for this trip')).not.toBeInTheDocument();
    expect(screen.queryByText(/The last one used up/)).not.toBeInTheDocument();
    expect(screen.queryByText('Pick a rule')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
  });

  it('opens a sheet from the pick button and swaps on selecting the other tile', async () => {
    const onSwap = vi.fn();
    renderRow(group(true), { onSwap });
    fireEvent.click(screen.getByRole('button', { name: 'Pick a different Peanut butter' }));
    const dialog = await screen.findByRole('dialog', { name: 'Which peanut butter this time?' });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /crunchy/ }));
    expect(onSwap).toHaveBeenCalledWith('skippy');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('marks only the rule\'s pick as Usual in the sheet', async () => {
    const members = [
      { itemId: 'jif', productId: 'p1', name: 'Peanut butter, creamy', onHand: 1 },
      { itemId: 'skippy', productId: 'p2', name: 'Peanut butter, crunchy', onHand: 0 },
    ];
    renderRow(group(true, members, 'skippy'));
    fireEvent.click(screen.getByRole('button', { name: 'Pick a different Peanut butter' }));
    await screen.findByRole('dialog');
    expect(screen.getAllByText('Usual')).toHaveLength(1);
    expect(screen.getByRole('radio', { name: /crunchy/ }).closest('label')).toHaveTextContent('Usual');
    expect(screen.getByRole('radio', { name: /creamy/ }).closest('label')).not.toHaveTextContent('Usual');
  });

  it('shows no Usual without a usual item', async () => {
    renderRow(group(true));
    fireEvent.click(screen.getByRole('button', { name: 'Pick a different Peanut butter' }));
    await screen.findByRole('dialog');
    expect(screen.queryByText('Usual')).not.toBeInTheDocument();
  });

  it('closes on Escape without swapping and returns focus to the pick button', async () => {
    const onSwap = vi.fn();
    renderRow(group(true), { onSwap });
    const pick = screen.getByRole('button', { name: 'Pick a different Peanut butter' });
    pick.focus();
    fireEvent.click(pick);
    await screen.findByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onSwap).not.toHaveBeenCalled();
    expect(pick).toHaveFocus();
  });

  it('has no pick button for a plain row or a single-member group', () => {
    const { unmount } = renderRow(baseEntry());
    expect(screen.queryByRole('button', { name: /Pick a different/ })).not.toBeInTheDocument();
    unmount();
    renderRow(group(true, [{ itemId: 'jif', productId: 'p1', name: 'Peanut butter, creamy', onHand: 1 }]));
    expect(screen.queryByRole('button', { name: /Pick a different/ })).not.toBeInTheDocument();
  });

  it('moves the unconfirmed rule into the row menu instead of a badge', async () => {
    renderRow(group(false));
    screen.getByRole('button', { name: 'Actions for Rolled oats' }).click();
    const item = await screen.findByRole('menuitem', { name: 'Pick a group rule…' });
    expect(item).toHaveAttribute('href', '/groups/pb#keep');
  });

  it('offers no rule item once the rule is confirmed', async () => {
    renderRow(group(true));
    screen.getByRole('button', { name: 'Actions for Rolled oats' }).click();
    await screen.findByRole('menuitem', { name: 'Remove Rolled oats' });
    expect(screen.queryByRole('menuitem', { name: 'Pick a group rule…' })).not.toBeInTheDocument();
  });
});

describe('ShoppingLineRow thumbnail', () => {
  const thumb = () => document.querySelector('[data-ui~="shopping-row-thumb"]')!;
  const groupEntry = (itemId: string) => baseEntry({
    itemId,
    group: {
      id: 'pb',
      name: 'Peanut butter',
      rule: 'favorite',
      ruleConfirmed: true,
      members: [
        { itemId: 'creamy', productId: 'p1', name: 'Creamy', onHand: 1, imageUrl: 'https://img.test/creamy.jpg' },
        { itemId: 'crunchy', productId: 'p2', name: 'Crunchy', onHand: 0, imageUrl: 'https://img.test/crunchy.jpg' },
      ],
    },
  });

  it('shows the item picture as a decorative image', () => {
    renderRow(baseEntry(), { imageUrl: 'https://img.test/oats.jpg' });
    const img = thumb().querySelector('img')!;
    expect(img).toHaveAttribute('src', 'https://img.test/oats.jpg');
    expect(img).toHaveAttribute('alt', '');
    expect(thumb()).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows the placeholder when the item has no picture', () => {
    renderRow(baseEntry());
    expect(thumb().querySelector('img')).toBeNull();
  });

  it('shows the chosen member picture for a group row, and follows a swap', () => {
    const view = renderRow(groupEntry('creamy'), { imageUrl: 'https://img.test/ignored.jpg' });
    expect(thumb().querySelector('img')).toHaveAttribute('src', 'https://img.test/creamy.jpg');
    view.unmount();
    renderRow(groupEntry('crunchy'), { imageUrl: 'https://img.test/ignored.jpg' });
    expect(thumb().querySelector('img')).toHaveAttribute('src', 'https://img.test/crunchy.jpg');
  });
});

describe('ShoppingLineRow on a phone', () => {
  afterEach(() => vi.restoreAllMocks());
  const onPhone = mockPhoneLayout;

  it('shows the amount as a chip that opens the amount sheet, not the item details', () => {
    onPhone();
    renderRow(baseEntry({ quantity: 5 }));
    const chip = screen.getByRole('button', { name: 'Change amount for Rolled oats, now 5' });
    expect(chip).toHaveTextContent('Buy 5');
    expect(screen.queryByRole('button', { name: 'One more Rolled oats' })).not.toBeInTheDocument();
    fireEvent.click(chip);
    expect(screen.getByRole('dialog', { name: 'Rolled oats to buy' })).toBeInTheDocument();
    expect(openedItem()).toBeNull();
  });

  it('explains the amount as the gap to the target, in the item\'s unit', () => {
    onPhone();
    renderRow(baseEntry({ quantity: 4, computedQuantity: 4, planBasis: { onHand: 2, target: { kind: 'none' }, replacing: 4, short: 4 } }));
    fireEvent.click(screen.getByRole('button', { name: 'Change amount for Rolled oats, now 4' }));
    const sheet = screen.getByRole('dialog', { name: 'Rolled oats to buy' });
    expect(sheet).toHaveTextContent('At home2 bags');
    expect(sheet).toHaveTextContent('Targetwhat you had before using 46 bags');
    expect(sheet).toHaveTextContent('To reach target4 bags');
    expect(sheet).toHaveTextContent("You'll have 6 bags after this trip.");
  });

  it('keeps the row actions menu beside the chip', () => {
    onPhone();
    renderRow(baseEntry());
    expect(screen.getByRole('button', { name: 'Actions for Rolled oats' })).toBeInTheDocument();
  });

  it('shows a read-only amount as a compact count that still names the unit', () => {
    onPhone();
    renderRow(baseEntry({ id: '' }), { canEditAmount: false });
    const amount = screen.getByRole('group', { name: 'Amount for Rolled oats: 2 bags' });
    expect(amount).toHaveTextContent('Buy 2');
    expect(screen.queryByRole('button', { name: /Change amount/ })).not.toBeInTheDocument();
  });
});
