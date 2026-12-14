import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { HistoryView } from '@stockbot/shared/types';
import { StockStanding } from './StockStanding';
import { historyPace, paceReason } from '../../testFixtures/wire';

const group: HistoryView = {
  id: 'group-1',
  kind: 'group',
  name: 'Beans',
  onHand: 4,
  pace: historyPace({ known: true, daysBetweenUses: 2.5, daysLeft: 10, daysLeftKnown: true, usesSoFar: 5, usesNeeded: 3 }),
  reason: paceReason({ kind: 'goal', buy: 2, onHand: 4 }),
  moves: [],
};

describe('StockStanding', () => {
  it('gives a group its count, days left and why', () => {
    render(<StockStanding view={group} />);
    expect(screen.getByText('4 on hand')).toBeInTheDocument();
    expect(screen.getByText('about 10 days left')).toBeInTheDocument();
    expect(screen.getByText('2 more meets the group goal.')).toBeInTheDocument();
  });

  it('leaves out days left when the shelf is empty', () => {
    render(<StockStanding view={{ ...group, onHand: 0, reason: paceReason({ kind: 'goal', buy: 3, onHand: 0 }) }} />);
    expect(screen.getByText('None on hand')).toBeInTheDocument();
    expect(screen.queryByText(/days left/)).not.toBeInTheDocument();
  });
});
