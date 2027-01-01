import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreChips } from './StoreChips';

const stores = [
  { id: 's1', name: 'Smiths' },
  { id: 's2', name: 'Costco' },
  { id: 's3', name: 'Whole Foods' },
];

describe('StoreChips', () => {
  afterEach(() => vi.restoreAllMocks());

  it('scrolls the newly selected chip into view', () => {
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    const { rerender } = render(<StoreChips stores={stores} selected="all" counts={{}} onSelect={() => {}} />);
    scrolled.length = 0;

    rerender(<StoreChips stores={stores} selected="s3" counts={{}} onSelect={() => {}} />);

    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).toBe(screen.getByRole('button', { name: /Whole Foods/ }));
    expect(scrolled[0]).toHaveAttribute('aria-pressed', 'true');
  });
});
