import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { installFakeBackend, jsonReply } from '../../test/fakeBackend';
import { SupplyOverride } from './SupplyOverride';

const OVERRIDE_PATH = '/api/products/p1/supply-override';

describe('in_group on supply override', () => {
  it('shows inline sentence and Open group settings link', async () => {
    const backend = installFakeBackend()
      .on('GET', OVERRIDE_PATH, { quantity: 2 })
      .on('PUT', OVERRIDE_PATH, jsonReply({
        error: 'This product is in a group. Change what the group keeps on hand.',
        code: 'in_group',
        members: { groupId: 'g1', groupName: 'Juice' },
      }, 409));
    render(
      <MemoryRouter>
        <SupplyOverride productId="p1" />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByLabelText('Quantity')).toBeInTheDocument());
    fireEvent.blur(screen.getByLabelText('Quantity'));
    expect(await screen.findByText(/This product is in a group/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open group settings ›' })).toHaveAttribute('href', '/groups/g1#keep');
    expect(backend.requests.find((r) => r.method === 'PUT')?.body).toEqual({ quantity: 2 });
  });
});
