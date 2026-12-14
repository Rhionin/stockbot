import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { HistoryView } from '@stockbot/shared/types';
import { RestockStanding } from './RestockStanding';
import { historyPace, paceReason } from '../../testFixtures/wire';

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
    reason: paceReason({ kind: 'rate', buy: 3, target: 5, need: 4.3, onHand: 2, months: 3 }),
    moves: [],
    ...overrides,
  } as HistoryView;
}

describe('RestockStanding', () => {
  it('labels each part of the sum in product terms', () => {
    render(<RestockStanding view={view()} source="household default" onEdit={vi.fn()} onPace={vi.fn()} />);
    expect(screen.getByText('Target supply')).toBeInTheDocument();
    expect(screen.getByText('Usage rate')).toBeInTheDocument();
    expect(screen.getByText('Target stock')).toBeInTheDocument();
    expect(screen.getByText('3 months')).toBeInTheDocument();
    expect(screen.getByText('20.7 days')).toBeInTheDocument();
    expect(screen.getByText('≈')).toBeInTheDocument();
    expect(screen.queryByText('4.3')).not.toBeInTheDocument();
  });

  it('keeps the source on the target supply for the editor and assistive tech', () => {
    const onEdit = vi.fn();
    render(<RestockStanding view={view()} source="household default" onEdit={onEdit} onPace={vi.fn()} />);
    const edit = screen.getByRole('button', { name: 'Change supply length: 3 months, from household default' });
    fireEvent.click(edit);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('says equals when the sum needs no rounding', () => {
    const exact = view({ reason: paceReason({ kind: 'rate', buy: 3, target: 5, need: 5, onHand: 2, months: 3 }) });
    render(<RestockStanding view={exact} source="this item" onEdit={vi.fn()} onPace={vi.fn()} />);
    expect(screen.getByText('=')).toBeInTheDocument();
  });

  it('opens the working behind the rate, and its link goes to History', () => {
    const onPace = vi.fn();
    const known = view({
      pace: {
        known: true, daysBetweenUses: 20.7, daysLeft: 9, daysLeftKnown: true, usesSoFar: 3, usesNeeded: 3,
        trackingSince: new Date(2026, 9, 7, 12).toISOString(), windowStart: new Date(2026, 9, 7, 12).toISOString(), windowDays: 62.1, windowCount: 3, sparkline: [],
      },
    });
    render(<RestockStanding view={known} source="household default" onEdit={vi.fn()} onPace={onPace} />);
    const rate = screen.getByRole('button', { name: '20.7 days between uses, how it was worked out' });
    expect(rate).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region')).not.toBeInTheDocument();

    fireEvent.click(rate);
    expect(rate).toHaveAttribute('aria-expanded', 'true');
    const why = screen.getByRole('region', { name: 'How 20.7 days was worked out' });
    expect(why).toHaveTextContent(/You used 3 in the 62.1 days since Oct 7, when tracking began\./);
    expect(why).toHaveTextContent('62.1 days ÷ 3= 20.7 days');
    expect(why).toHaveTextContent('Over 3 months that is 4.3 uses, so the target is 5.');

    fireEvent.click(screen.getByRole('button', { name: /See these uses in History/ }));
    expect(onPace).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('closes the working on Escape, on a tap elsewhere and on a second tap', () => {
    render(<div><span>elsewhere</span><RestockStanding view={view()} source="this item" onEdit={vi.fn()} onPace={vi.fn()} /></div>);
    const rate = screen.getByRole('button', { name: /between uses, how it was worked out/ });

    fireEvent.click(rate);
    expect(screen.getByRole('region')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(rate).toHaveFocus();

    fireEvent.click(rate);
    fireEvent.pointerDown(screen.getByText('elsewhere'));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();

    fireEvent.click(rate);
    fireEvent.click(rate);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('keeps a tap inside the working open', () => {
    render(<RestockStanding view={view()} source="this item" onEdit={vi.fn()} onPace={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /between uses, how it was worked out/ }));
    fireEvent.pointerDown(screen.getByText(/Every use counts/));
    expect(screen.getByRole('region')).toBeInTheDocument();
  });

  it('keeps the supply length plain when there is no source to edit', () => {
    render(<RestockStanding view={view()} source={null} onEdit={vi.fn()} onPace={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /^Change supply length/ })).not.toBeInTheDocument();
  });

  it('says what is still being learned', () => {
    const learning = view({
      pace: historyPace({ usesSoFar: 2, usesNeeded: 3 }),
      reason: paceReason({ kind: 'replace', buy: 1, target: 0, onHand: 2, months: 3 }),
    });
    render(<RestockStanding view={learning} source="household default" onEdit={vi.fn()} onPace={vi.fn()} />);
    expect(screen.getByText(/Learning your pace: 2 of 3 uses/)).toBeInTheDocument();
    expect(screen.getByText('?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '? days between uses, not known yet, why' }));
    const why = screen.getByRole('region', { name: 'Why the usage rate is not known yet' });
    expect(why).toHaveTextContent('2 of 3 uses so far.');
    expect(why).toHaveTextContent('3 uses set your rate.');
  });

  it('shows a fixed amount the household keeps', () => {
    const fixed = view({ reason: paceReason({ kind: 'fixed', buy: 3, target: 5, onHand: 2, months: 3 }) });
    render(<RestockStanding view={fixed} source="this item" onEdit={vi.fn()} onPace={vi.fn()} />);
    expect(screen.getByText(/You keep/)).toBeInTheDocument();
  });
});
