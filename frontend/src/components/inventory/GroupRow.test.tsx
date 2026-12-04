import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { b4A11y, b4Label, b5A11y, b5Label } from '../groups/groupGoalCopy';
import { GroupRow } from './GroupRow';
import type { ShelfGroupRow } from './shelf';

function rowWithGoalWarning(goalWarning: NonNullable<ShelfGroupRow['goalWarning']>): ShelfGroupRow {
  return {
    kind: 'group',
    id: 'group-1',
    group: {
      id: 'group-1',
      name: 'Pantry mix',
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
    },
    members: [],
    photoName: 'Pantry mix',
    status: '0 on hand',
    rulePill: null,
    pinLabel: 'Pin',
    meter: { now: 0, max: 1, text: '0' },
    goalWarning,
  };
}

function mount(row: ShelfGroupRow) {
  render(
    <MantineProvider env="test">
      <MemoryRouter>
        <GroupRow
          row={row}
          expanded={false}
          onToggle={vi.fn()}
          onMove={vi.fn()}
          onOpenMember={vi.fn()}
          onChanged={vi.fn()}
        />
      </MemoryRouter>
    </MantineProvider>,
  );
}

describe('GroupRow goal warning', () => {
  it('renders the size-missing single-blocker CTA from master', () => {
    const text = 'Add a net size for Oats to keep 24 oz on hand.';
    mount(rowWithGoalWarning({
      text,
      singleBlocker: { productId: 'product-oats', name: 'Oats', reason: 'size_missing' },
    }));
    expect(screen.getByText(text)).toBeInTheDocument();
    const cta = screen.getByRole('link', { name: b4A11y('Oats') });
    expect(cta).toHaveTextContent(b4Label);
    expect(cta).toHaveAttribute('href', '/products/product-oats');
    expect(screen.queryByRole('link', { name: 'Open group settings ›' })).not.toBeInTheDocument();
  });

  it('renders the other-blocker single-blocker CTA from master', () => {
    const text = 'Edit the size for Juice to keep 48 oz on hand.';
    mount(rowWithGoalWarning({
      text,
      singleBlocker: { productId: 'product-juice', name: 'Juice', reason: 'units_mismatch' },
    }));
    expect(screen.getByText(text)).toBeInTheDocument();
    const cta = screen.getByRole('link', { name: b5A11y('Juice') });
    expect(cta).toHaveTextContent(b5Label);
    expect(cta).toHaveAttribute('href', '/products/product-juice');
    expect(screen.queryByRole('link', { name: 'Open group settings ›' })).not.toBeInTheDocument();
  });

  it('renders Open group settings when the warning has no single blocker', () => {
    const text = 'Add net sizes for 2 products to keep 24 oz on hand.';
    mount(rowWithGoalWarning({ text }));
    expect(screen.getByText(text)).toBeInTheDocument();
    const settings = screen.getByRole('link', { name: 'Open group settings ›' });
    expect(settings).toHaveAttribute('href', '/groups/group-1#keep');
    expect(screen.queryByRole('link', { name: b4Label })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: b5Label })).not.toBeInTheDocument();
  });
});