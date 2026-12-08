import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { nth } from '@stockbot/shared/indexed';
import type { ItemInstanceWithStatus } from '@stockbot/shared/types';
import { ItemInstanceList } from './ItemInstanceList';

const DAY_MS = 24 * 60 * 60 * 1000;

const instance = (
  id: string,
  expiresAt: string | null,
  expiryStatus: ItemInstanceWithStatus['expiryStatus'] = 'ok',
  stockInAt = '2026-01-01T00:00:00Z',
): ItemInstanceWithStatus => ({
  id,
  itemId: 'item-1',
  stockInAt,
  expiresAt,
  removedAt: null,
  removalReason: null,
  createdAt: stockInAt,
  expiryStatus,
});

describe('ItemInstanceList', () => {
  it('sorts dated packages by expiry, then undated by arrival, and computes badges from the dates', () => {
    const now = Date.now();
    render(<ItemInstanceList itemId="item-1" instances={[
      instance('late-undated', null, 'expired', '2026-03-01T00:00:00Z'),
      instance('near', new Date(now + (2 * DAY_MS)).toISOString()),
      instance('early-undated', null, 'ok', '2026-02-01T00:00:00Z'),
      instance('expired', new Date(now - (2 * DAY_MS)).toISOString()),
    ]}
    />);

    const rows = screen.getAllByRole('listitem');
    expect(within(nth(rows, 0)).getByText('Expired')).toBeInTheDocument();
    expect(within(nth(rows, 1)).getByText('Near expiry')).toBeInTheDocument();
    expect(nth(rows, 2)).toHaveTextContent('Stocked in Feb 1, 2026');
    expect(nth(rows, 3)).toHaveTextContent('Stocked in Mar 1, 2026');
    expect(within(nth(rows, 3)).queryByText('Expired')).not.toBeInTheDocument();
  });

  it('shows no placeholder or prompt for a package without an expiry date', () => {
    render(<ItemInstanceList itemId="item-1" instances={[instance('undated', null)]} />);

    expect(screen.getByRole('listitem')).toHaveTextContent('Stocked in Jan 1, 2026');
    expect(screen.queryByText(/expiration date/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Expires/)).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('says plainly when no packages are on hand', () => {
    render(<ItemInstanceList itemId="item-1" instances={[]} />);

    expect(screen.getByText('No packages on hand.')).toBeInTheDocument();
  });
});
