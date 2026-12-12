import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { GroupRow } from './GroupRow';
import type { ShelfGroupRow, ShelfMember } from './shelf';

const member = (extra: Partial<ShelfMember> = {}): ShelfMember => ({
  productId: 'product-black',
  itemId: 'item-black',
  name: 'Black beans',
  onHand: 2,
  unitOfMeasure: 'can',
  netAmount: 15,
  netUnit: 'oz',
  nearExpiryCount: 0,
  expiredCount: 0,
  ...extra,
});

function groupRow(extra: Partial<ShelfGroupRow> = {}): ShelfGroupRow {
  return {
    kind: 'group',
    id: 'group-1',
    group: {
      id: 'group-1',
      name: 'Beans',
      rule: 'same_as_ran_out',
      ruleConfirmed: true,
      members: [],
      runningLow: false,
      target: null,
      amountAvailable: true,
      amountUnit: null,
      amountBlockers: [],
      defaultKind: 'months',
      defaultMonths: 3,
      version: 'v1',
      usage: null,
    },
    members: [member(), member({ productId: 'product-chick', itemId: 'item-chick', name: 'Chickpeas', onHand: 0, noRestock: true })],
    photoName: 'Beans',
    quantity: '45 oz',
    pooled: true,
    note: { text: 'Pooled group · 2 products', warn: false },
    goalWarning: null,
    ...extra,
  };
}

function mount(row: ShelfGroupRow, expanded = false, onOpenMember = vi.fn()) {
  render(
    <MemoryRouter>
      <GroupRow row={row} expanded={expanded} onToggle={vi.fn()} onOpenMember={onOpenMember} />
    </MemoryRouter>,
  );
}

describe('GroupRow', () => {
  it('summarises the group on one line, a note line, and a combined quantity', () => {
    mount(groupRow());

    expect(screen.getByRole('heading', { name: 'Beans' })).toBeInTheDocument();
    expect(document.querySelector('.shelf-note')).toHaveTextContent('Pooled group · 2 products');
    expect(document.querySelector('.shelf-qty')).toHaveTextContent('45 oz');
    expect(document.querySelector('.shelf-qty small')).toHaveTextContent('combined');
    expect(screen.getByRole('button', { name: 'Expand Beans' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('labels a package count without "combined"', () => {
    mount(groupRow({ quantity: '3 cans', pooled: false }));

    expect(document.querySelector('.shelf-qty')).toHaveTextContent('3 cans');
    expect(document.querySelector('.shelf-qty small')).toBeNull();
  });

  it('keeps meters, pins, history and member menus out of the row', () => {
    mount(groupRow(), true);

    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'History' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open group settings ›' })).toHaveAttribute('href', '/groups/group-1');
  });

  it('lists members with the same lines as an item row and opens one in the pane', () => {
    const onOpenMember = vi.fn();
    mount(groupRow(), true, onOpenMember);

    const black = document.getElementById('shelf-row-item-black');
    expect(black?.querySelector('.shelf-note')).toHaveTextContent('15 oz can');
    expect(black?.querySelector('.shelf-qty')).toHaveTextContent('2 cans');
    const chick = document.getElementById('shelf-row-item-chick');
    expect(chick?.querySelector('.shelf-note')).toHaveTextContent('Not restocked');
    expect(chick?.querySelector('.shelf-qty')).toHaveTextContent('Out');

    fireEvent.click(chick!);
    expect(onOpenMember).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'item-chick' }));
  });
});
