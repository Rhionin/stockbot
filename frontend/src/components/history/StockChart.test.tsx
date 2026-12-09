import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { HistoryView } from '@stockbot/shared/types';
import { StockChart } from './StockChart';
import { buildSeries } from './stockSeries';

const NOW = new Date('2026-12-08T12:00:00Z');

function move(id: string, direction: 'in' | 'out', quantity: number, at: string) {
  return { id, itemId: 'i', direction, quantity, at, source: 'manual', productId: 'p', productName: 'Beans' } as const;
}

function view(onHand: number, known = true): HistoryView {
  return {
    kind: 'product', id: 'i', productId: 'p', shelved: false, name: 'Beans', detail: '', onHand,
    pace: known
      ? { known: true, daysBetweenUses: 10, daysLeft: 30, daysLeftKnown: true, usesSoFar: 4, usesNeeded: 3, windowStart: '2026-10-07T00:00:00Z', windowDays: 62, windowCount: 6, sparkline: [] }
      : { known: false, daysLeftKnown: false, usesSoFar: 1, usesNeeded: 3, sparkline: [] },
    reason: { kind: 'rate', buy: 2, target: 5, onHand, months: 3 },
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
  const live = () => group.querySelector('.stock-chart-sr')?.textContent ?? '';
  return { group, live };
}

describe('StockChart', () => {
  it('labels the axis with the item’s unit, not a fixed word', () => {
    const { group } = chart('carton');
    const axis = Array.from(group.querySelectorAll('svg text')).map((node) => node.textContent);
    expect(axis).toContain('carton');
    expect(axis).not.toContain('jars');
  });

  it('leaves the axis unlabeled without a unit', () => {
    const { group } = chart();
    expect(Array.from(group.querySelectorAll('svg text')).map((node) => node.textContent)).not.toContain('jars');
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
});
