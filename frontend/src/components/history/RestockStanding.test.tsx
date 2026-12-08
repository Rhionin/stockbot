import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { HistoryView } from '@stockbot/shared/types';
import { RestockStanding } from './RestockStanding';

function view(overrides: Partial<HistoryView> = {}): HistoryView {
  return {
    kind: 'product',
    id: 'i',
    productId: 'p',
    shelved: false,
    name: 'Beans',
    detail: '',
    onHand: 2,
    pace: {
      known: true,
      daysBetweenUses: 20.7,
      daysLeft: 9,
      daysLeftKnown: true,
      usesSoFar: 3,
      usesNeeded: 3,
      sparkline: [],
    },
    reason: { kind: 'rate', buy: 3, target: 5, need: 4.3, onHand: 2, months: 3 },
    moves: [],
    ...overrides,
  } as HistoryView;
}

describe('RestockStanding', () => {
  it('shows the sum behind the target and wires both terms', () => {
    const onEdit = vi.fn();
    const onPace = vi.fn();
    render(<RestockStanding view={view()} source="household default" onEdit={onEdit} onPace={onPace} />);
    expect(screen.getByText('3 months')).toBeInTheDocument();
    expect(screen.getByText('household default')).toBeInTheDocument();
    expect(screen.getByText('20.7 days')).toBeInTheDocument();
    expect(screen.getByText('4.3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Change supply length/ }));
    fireEvent.click(screen.getByRole('button', { name: /see how it was worked out/ }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onPace).toHaveBeenCalledTimes(1);
  });

  it('keeps the supply length plain when there is no source to edit', () => {
    render(<RestockStanding view={view()} source={null} onEdit={vi.fn()} onPace={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /^Change supply length/ })).not.toBeInTheDocument();
  });

  it('says what is still being learned', () => {
    const learning = view({
      pace: { known: false, daysLeftKnown: false, usesSoFar: 2, usesNeeded: 3, sparkline: [] },
      reason: { kind: 'replace', buy: 1, target: 0, onHand: 2, months: 3 },
    });
    render(<RestockStanding view={learning} source="household default" onEdit={vi.fn()} onPace={vi.fn()} />);
    expect(screen.getByText(/Learning your pace: 2 of 3 uses/)).toBeInTheDocument();
    expect(screen.getByText('?')).toBeInTheDocument();
  });

  it('shows a fixed amount the household keeps', () => {
    const fixed = view({ reason: { kind: 'fixed', buy: 3, target: 5, onHand: 2, months: 3 } });
    render(<RestockStanding view={fixed} source="this item" onEdit={vi.fn()} onPace={vi.fn()} />);
    expect(screen.getByText(/You keep/)).toBeInTheDocument();
  });
});
