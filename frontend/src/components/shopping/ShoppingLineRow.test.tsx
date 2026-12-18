import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ShoppingListEntry } from '@stockbot/shared/types';
import { shoppingListEntry } from '../../testFixtures/wire';
import { ShoppingLineRow, type ShoppingLineRowProps } from './ShoppingLineRow';

const baseEntry = (fields: Partial<ShoppingListEntry> = {}) => shoppingListEntry({
  id: 'line-1',
  itemId: 'oats',
  quantity: 2,
  source: 'auto',
  purchasedAt: null,
  ...fields,
});

const renderRow = (entry: ShoppingListEntry, props: Partial<ShoppingLineRowProps> = {}) => render(
  <MemoryRouter>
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
  </MemoryRouter>,
);

describe('ShoppingLineRow meta line', () => {
  it('flags nothing on hand as the danger state and says what it replaces', () => {
    renderRow(baseEntry({ basis: { mode: 'replenish', instanceCount: 0, consumedUnits: 2, requested: 2, targetQuantity: 4 } }));
    const onHand = screen.getByText('0 on hand');
    expect(onHand).toHaveAttribute('data-stock-state', 'out');
    expect(onHand.closest('[data-ui~="shopping-row-meta"]')).toHaveTextContent('0 on hand, replacing 2 you used');
  });

  it('does not repeat the server note when the meta line already says what it replaces', () => {
    renderRow(baseEntry({
      note: 'replacing 2 you used',
      basis: { mode: 'replenish', instanceCount: 0, consumedUnits: 2, requested: 2 },
    }));
    expect(screen.getAllByText(/replacing 2 you used/)).toHaveLength(1);
  });

  it('flags some on hand below target as the warning state and says what it keeps', () => {
    renderRow(baseEntry({ basis: { mode: 'target', instanceCount: 2, consumedUnits: 0, requested: 2, targetQuantity: 4 } }));
    expect(screen.getByText('2 on hand')).toHaveAttribute('data-stock-state', 'low');
    expect(screen.getByText(/, keeping 4/)).toBeInTheDocument();
    expect(screen.queryByText(/replacing/)).not.toBeInTheDocument();
  });

  it('leaves at or above target in the plain state', () => {
    renderRow(baseEntry({ basis: { mode: 'target', instanceCount: 4, consumedUnits: 0, requested: 1, targetQuantity: 4 } }));
    expect(screen.getByText('4 on hand')).toHaveAttribute('data-stock-state', 'full');
  });

  it('shows no restock source, rule badge or inventory hint', () => {
    renderRow(baseEntry({ id: '' }), { canEditAmount: false });
    expect(screen.queryByText(/household default/)).not.toBeInTheDocument();
    expect(screen.queryByText(/a month, so/)).not.toBeInTheDocument();
    expect(screen.queryByText('Updates when inventory changes')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Amount for Rolled oats' })).toHaveTextContent('2 bags');
  });
});

describe('ShoppingLineRow group rule', () => {
  const group = (ruleConfirmed: boolean) => baseEntry({
    group: {
      id: 'oats-group',
      name: 'Oats',
      rule: 'favorite',
      ruleConfirmed,
      members: [
        { itemId: 'oats', productId: 'p1', name: 'Rolled oats', onHand: 0 },
        { itemId: 'steel', productId: 'p2', name: 'Steel cut oats', onHand: 1 },
      ],
    },
  });

  it('moves the unconfirmed rule into the row menu instead of a badge', async () => {
    renderRow(group(false));
    expect(screen.queryByText('Pick a rule')).not.toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    screen.getByRole('button', { name: 'Actions for Rolled oats' }).click();
    const item = await screen.findByRole('menuitem', { name: 'Pick a group rule…' });
    expect(item).toHaveAttribute('href', '/groups/oats-group#keep');
  });

  it('offers no rule item once the rule is confirmed', async () => {
    renderRow(group(true));
    screen.getByRole('button', { name: 'Actions for Rolled oats' }).click();
    await screen.findByRole('menuitem', { name: 'Remove Rolled oats' });
    expect(screen.queryByRole('menuitem', { name: 'Pick a group rule…' })).not.toBeInTheDocument();
  });
});
