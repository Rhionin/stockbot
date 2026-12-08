import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StockBar } from './StockBar';

describe('StockBar', () => {
  it('fills to on hand over the target and says so', () => {
    render(<StockBar onHand={3} target={5} />);
    const meter = screen.getByRole('meter', { name: 'Stock on hand' });
    expect(meter).toHaveAttribute('aria-valuetext', '3 of 5 on hand');
    expect(meter).toHaveAttribute('data-stock', 'low');
    expect(meter.querySelector('.stock-bar-fill')).toHaveStyle({ width: '60%' });
  });

  it('is full and calm once the target is met, even past it', () => {
    render(<StockBar onHand={7} target={5} />);
    const meter = screen.getByRole('meter');
    expect(meter).toHaveAttribute('data-stock', 'full');
    expect(meter).toHaveAttribute('aria-valuenow', '5');
    expect(meter.querySelector('.stock-bar-fill')).toHaveStyle({ width: '100%' });
  });

  it('is empty and red with nothing on hand', () => {
    render(<StockBar onHand={0} target={4} />);
    const meter = screen.getByRole('meter');
    expect(meter).toHaveAttribute('data-stock', 'out');
    expect(meter.querySelector('.stock-bar-fill')).toHaveStyle({ width: '0%' });
  });

  it('draws nothing when there is no target to measure against', () => {
    const { container } = render(<StockBar onHand={3} target={0} />);
    expect(container).toBeEmptyDOMElement();
  });
});
