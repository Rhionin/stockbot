import { describe, expect, it } from 'vitest';
import { stockColors } from './stockState';

/** Pre-Step-2a web literals (master @003ba8b1). Hex compared case-insensitively. */
const WEB_BASELINE_STOCK = {
  full: '#0d9488',
  low: '#f59e0b',
  out: '#ef4444',
} as const;

function normHex(color: string): string {
  return color.startsWith('#') ? color.toLowerCase() : color;
}

describe('web brand token parity', () => {
  it('preserves pre-refactor stock swatches wired through stockState', () => {
    expect({
      full: normHex(stockColors.full),
      low: normHex(stockColors.low),
      out: normHex(stockColors.out),
    }).toEqual(WEB_BASELINE_STOCK);
  });
});
