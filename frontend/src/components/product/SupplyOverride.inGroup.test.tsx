import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { installFakeBackend, jsonReply } from '../../test/fakeBackend';
import { SupplyOverride } from './SupplyOverride';

const OVERRIDE_PATH = '/api/products/p1/supply-override';

describe('supply override loading', () => {
  it('shows a loading status, not Account default, until the saved override arrives', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    installFakeBackend().on('GET', OVERRIDE_PATH, async () => {
      await gate;
      return { quantity: 4 };
    });
    render(
      <MemoryRouter>
        <SupplyOverride productId="p1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('status', { name: 'Loading supply' })).toBeInTheDocument();
    expect(screen.queryByText('Account default')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Supply')).not.toBeInTheDocument();
    release();
    expect(await screen.findByLabelText('Quantity')).toHaveValue('4');
    expect(screen.queryByRole('status', { name: 'Loading supply' })).not.toBeInTheDocument();
  });

  it('offers Try again after a failed read and shows the saved override on retry', async () => {
    let calls = 0;
    const backend = installFakeBackend().on('GET', OVERRIDE_PATH, () => {
      calls += 1;
      return calls === 1 ? jsonReply({ error: 'Supply is unavailable.' }, 500) : { quantity: 7 };
    });
    render(
      <MemoryRouter>
        <SupplyOverride productId="p1" />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByLabelText('Supply')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Quantity')).toHaveValue('7');
    expect(backend.requests.filter((r) => r.method === 'GET')).toHaveLength(2);
  });
});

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
