import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { HistoryView } from '@stockbot/shared/types';
import { StockChart } from './StockChart';
import { buildSeries } from './stockSeries';
import { historyPace, paceReason } from '../../testFixtures/wire';

const NOW = new Date('2026-12-08T12:00:00Z');

function move(id: string, direction: 'in' | 'out', quantity: number, at: string) {
  return { id, itemId: 'i', direction, quantity, at, source: 'manual', productId: 'p', productName: 'Beans' } as const;
}

function view(onHand: number, known = true): HistoryView {
  return {
    kind: 'product', id: 'i', productId: 'p', shelved: false, name: 'Beans', detail: '', onHand,
    pace: known
      ? historyPace({ known: true, daysBetweenUses: 10, daysLeft: 30, daysLeftKnown: true, usesSoFar: 4, usesNeeded: 3, windowStart: '2026-10-07T00:00:00Z', windowDays: 62, windowCount: 6 })
      : historyPace({ usesSoFar: 1, usesNeeded: 3 }),
    reason: paceReason({ kind: 'rate', buy: 2, target: 5, onHand, months: 3 }),
    moves: [
      move('a', 'in', 6, '2026-10-08T12:00:00Z'),
      move('b', 'out', 1, '2026-11-01T12:00:00Z'),
      move('c', 'out', 2, '2026-11-20T12:00:00Z'),
    ],
  };
}

function chart(unit?: string, onHand = 3) {
  const series = buildSeries(view(onHand), NOW);
  if (series === null) throw new Error('expected a series');
  render(<StockChart series={series} targetLabel="target 5" unit={unit} />);
  const group = screen.getByRole('group', { name: 'Stock on hand over time' });
  const live = () => group.querySelector('[aria-live="polite"]')?.textContent ?? '';
  return { group, live };
}

const windows = (group: HTMLElement | undefined) => group?.querySelectorAll('.stock-chart-window'); // SVG chart internal, no accessible equivalent
const uses = (group: HTMLElement | undefined) => Array.from(group?.querySelectorAll('.stock-chart-use') ?? []); // SVG chart internal, no accessible equivalent

describe('StockChart', () => {
  it('labels the axis with the item’s unit, not a fixed word', () => {
    const { group } = chart('carton');
    expect(within(group).getByText('carton')).toBeInTheDocument();
    expect(within(group).queryByText('jars')).not.toBeInTheDocument();
  });

  it('leaves the axis unlabeled without a unit', () => {
    const { group } = chart();
    expect(within(group).queryByText('jars')).not.toBeInTheDocument();
    expect(within(group).queryByText('carton')).not.toBeInTheDocument();
  });

  it('reads today on focus and clears on Escape and blur', () => {
    const { group, live } = chart('jar');
    expect(live()).toBe('');
    fireEvent.focus(group);
    expect(live()).toContain('3 on hand');
    fireEvent.keyDown(group, { key: 'Escape' });
    expect(live()).toBe('');
    fireEvent.focus(group);
    fireEvent.blur(group);
    expect(live()).toBe('');
  });

  it('steps through the events with the arrows and snaps to what happened that day', () => {
    const { group, live } = chart('jar');
    fireEvent.focus(group);
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(live()).toContain('Used 2');
    expect(live()).toContain('3 on hand');
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(live()).toContain('Used 1');
    expect(live()).toContain('5 on hand');
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(live()).toContain('Used 2');
  });

  it('jumps to the start with Home and to the forecast end with End', () => {
    const { group, live } = chart('jar');
    fireEvent.focus(group);
    fireEvent.keyDown(group, { key: 'Home' });
    expect(live()).toContain('0 on hand');
    fireEvent.keyDown(group, { key: 'End' });
    expect(live()).toMatch(/projected/);
    expect(live()).toMatch(/^About /);
  });

  it('says the shelf is out when the forecast reaches zero', () => {
    const { group, live } = chart('jar', 1);
    fireEvent.focus(group);
    fireEvent.keyDown(group, { key: 'End' });
    expect(live()).toContain('out · projected');
    expect(group.textContent).toMatch(/out ~/);
  });

  it('shows a projected count part way to run-out', () => {
    const { group, live } = chart('jar', 30);
    fireEvent.focus(group);
    fireEvent.keyDown(group, { key: 'End' });
    expect(live()).toMatch(/~\d+(\.\d)? left · projected/);
  });

  describe('pace window and counted uses', () => {
    function counted(quantities: number[]) {
      const base = view(3);
      base.pace = { ...base.pace, trackingSince: '2026-10-07T00:00:00Z' };
      base.moves = [
        move('a', 'in', 6, '2026-10-08T12:00:00Z'),
        ...quantities.map((quantity, index) => move(`u${index}`, 'out', quantity, `2026-11-${String(index * 10 + 2).padStart(2, '0')}T12:00:00Z`)),
      ];
      const series = buildSeries(base, NOW);
      if (series === null) throw new Error('expected a series');
      render(<StockChart series={series} targetLabel="target 5" />);
      return screen.getByRole('group', { name: 'Stock on hand over time' });
    }

    it('tints the window and numbers each counted use', () => {
      const group = counted([1, 1]);
      expect(windows(group)).toHaveLength(1);
      const marks = uses(group);
      expect(marks.map((mark) => mark.textContent)).toEqual(['1', '2']);
    });

    it('marks counted uses without digits when one used more than a unit', () => {
      const group = counted([2, 1]);
      const marks = uses(group);
      expect(marks).toHaveLength(2);
      expect(marks.map((mark) => mark.textContent)).toEqual(['', '']);
    });

    it('marks no uses and tints no window while the rate is unknown and tracking is unset', () => {
      const series = buildSeries({ ...view(3, false) }, NOW);
      if (series === null) throw new Error('expected a series');
      render(<StockChart series={series} targetLabel="target 5" />);
      const group = screen.getAllByRole('group', { name: 'Stock on hand over time' }).at(-1);
      expect(windows(group)).toHaveLength(0);
      expect(uses(group)).toHaveLength(0);
    });
  });

  it('draws two uses recorded at the same instant', () => {
    const base = view(3);
    base.pace = { ...base.pace, trackingSince: '2026-10-07T00:00:00Z' };
    base.moves = [
      move('a', 'in', 6, '2026-10-08T12:00:00Z'),
      move('b', 'out', 1, '2026-11-01T12:00:00Z'),
      move('c', 'out', 1, '2026-11-01T12:00:00Z'),
    ];
    const series = buildSeries(base, NOW);
    if (series === null) throw new Error('expected a series');
    render(<StockChart series={series} targetLabel="target 5" />);
    expect(uses(screen.getByRole('group', { name: 'Stock on hand over time' }))).toHaveLength(2);
  });
});
