import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { HistoryView } from '@stockbot/shared/types';
import { StockStanding } from './StockStanding';

const base: HistoryView = {
  id: 'item-1',
  kind: 'product',
  productId: 'prod-1',
  shelved: false,
  name: 'Peanut butter',
  onHand: 4,
  pace: { known: true, daysBetweenUses: 20.7, daysLeft: 82, daysLeftKnown: true, usesSoFar: 3, usesNeeded: 3, sparkline: [] },
  reason: { kind: 'rate', buy: 1, target: 5, need: 4.348, onHand: 4, months: 3 },
  moves: [],
};

describe('StockStanding', () => {
  it('shows the sum that makes the target, rounded up, then the bar and how short it is', () => {
    render(<StockStanding view={base} showOnHand={false} />);
    expect(screen.getByText('3 months at 1 every 20.7 days is 4.3, rounded up to keep 5.')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Stock on hand' })).toHaveAttribute('aria-valuetext', '4 of 5 on hand');
    expect(screen.getByText('1 short')).toBeInTheDocument();
    expect(screen.getByText(/about 82 days left/)).toBeInTheDocument();
  });

  it('says nothing is short once the target is met', () => {
    render(<StockStanding view={{ ...base, onHand: 6, reason: { ...base.reason!, onHand: 6, buy: 0 } }} showOnHand={false} />);
    expect(screen.queryByText(/short/)).not.toBeInTheDocument();
    expect(screen.getByRole('meter')).toHaveAttribute('data-stock', 'full');
  });

  it('skips the sum for a target the household set itself', () => {
    render(<StockStanding view={{ ...base, reason: { kind: 'fixed', buy: 1, target: 5, onHand: 4 } }} showOnHand={false} />);
    expect(screen.queryByText(/rounded up/)).not.toBeInTheDocument();
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuetext', '4 of 5 on hand');
  });

  it('falls back to the reason line, and the count when asked, with no target', () => {
    const learning: HistoryView = {
      ...base,
      onHand: 2,
      pace: { known: false, daysLeftKnown: false, usesSoFar: 2, usesNeeded: 3, sparkline: [] },
      reason: { kind: 'replace', buy: 1, onHand: 2, owed: 1, months: 3 },
    };
    const { rerender } = render(<StockStanding view={learning} showOnHand />);
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
    expect(screen.getByText('2 on hand')).toBeInTheDocument();
    expect(screen.getByText('Until your pace is known, what you use goes back on your list: 1 so far.')).toBeInTheDocument();
    rerender(<StockStanding view={learning} showOnHand={false} />);
    expect(screen.queryByText('2 on hand')).not.toBeInTheDocument();
  });
});
