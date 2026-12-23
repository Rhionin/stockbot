import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StockOutInstanceSelector } from './StockOutInstanceSelector';

vi.mock('../../api/client', () => ({ listItemInstances: vi.fn() }));
import { listItemInstances } from '../../api/client';

afterEach(() => vi.clearAllMocks());

describe('StockOutInstanceSelector wording', () => {
  it('says packages, not instances, while loading and when empty', async () => {
    vi.mocked(listItemInstances).mockResolvedValue([]);
    const { container } = render(<StockOutInstanceSelector itemId="i" value="" onChange={() => undefined} />);
    expect(screen.getByLabelText('Loading packages')).toBeTruthy();
    expect(await screen.findByText('No packages available.')).toBeTruthy();
    expect(container.textContent).not.toMatch(/instances/i);
  });

  it('says packages in the load error', async () => {
    vi.mocked(listItemInstances).mockRejectedValue('boom');
    const { container } = render(<StockOutInstanceSelector itemId="i" value="" onChange={() => undefined} />);
    expect(await screen.findByText(/Unable to load packages\./)).toBeTruthy();
    expect(container.textContent).not.toMatch(/instances/i);
  });

  it('labels the picker as a package', async () => {
    vi.mocked(listItemInstances).mockResolvedValue([{
      id: 'a', itemId: 'i', stockInAt: '2026-01-01T00:00:00Z', expiresAt: null, removedAt: null,
      removalReason: null, createdAt: '2026-01-01T00:00:00Z', expiryStatus: 'ok',
    }]);
    const { container } = render(<StockOutInstanceSelector itemId="i" value="" onChange={() => undefined} />);
    expect(await screen.findByRole('radiogroup', { name: 'Package to remove' })).toBeTruthy();
    expect(container.textContent).not.toMatch(/instances/i);
  });
});
