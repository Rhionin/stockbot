import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CategorySummary } from '../../restock/types';
import { CategoryList } from './CategoryList';
import { splitCategories } from './categoryOrder';

function cat(id: string, items: number, ownTargets = 0): CategorySummary {
  return { id, name: `Cat ${id}`, items, ownTargets, valueLabel: '3 months', sourceLabel: 'Household default' };
}

describe('splitCategories', () => {
  it('puts categories with items first and the empty ones apart', () => {
    const { shown, empty } = splitCategories([cat('a', 0), cat('b', 2), cat('c', 0), cat('d', 1)]);
    expect(shown.map((c) => c.id)).toEqual(['b', 'd']);
    expect(empty.map((c) => c.id)).toEqual(['a', 'c']);
  });

  it('shows everything with no disclosure when every category is empty', () => {
    const { shown, empty } = splitCategories([cat('a', 0), cat('b', 0)]);
    expect(shown).toHaveLength(2);
    expect(empty).toEqual([]);
  });
});

describe('CategoryList', () => {
  it('collapses empty categories behind a disclosure and opens a row', () => {
    const onOpen = vi.fn();
    render(<CategoryList categories={[cat('a', 0), cat('b', 12, 2)]} onOpen={onOpen} />);
    expect(screen.getByText('12 items · 2 set their own target')).toBeInTheDocument();
    expect(screen.queryByText('Cat a')).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Show 1 empty category' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide empty categories' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Cat a')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cat b'));
    expect(onOpen).toHaveBeenCalledWith('b');
  });

  it('has no disclosure when all categories are empty', () => {
    render(<CategoryList categories={[cat('a', 0)]} onOpen={() => undefined} />);
    expect(screen.getByText('Cat a')).toBeInTheDocument();
    expect(screen.queryByText(/empty categor/)).not.toBeInTheDocument();
  });
});
