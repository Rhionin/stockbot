import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { installFakeBackend } from '../../test/fakeBackend';
import { InventoryPage } from './InventoryPage';

describe('empty inventory', () => {
  it('offers Add an item, which opens the add sheet, and Scan with camera, which opens the scan queue camera', async () => {
    installFakeBackend();
    vi.stubGlobal('EventSource', class { addEventListener() {} close() {} });
    render(<MemoryRouter><InventoryPage /></MemoryRouter>);

    const empty = (await screen.findByText('Your inventory is empty.')).closest('[data-ui~="inventory-empty"]') as HTMLElement;
    expect(within(empty).getByRole('link', { name: 'Scan with camera' })).toHaveAttribute('href', '/?camera=1');

    fireEvent.click(within(empty).getByRole('button', { name: 'Add an item' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
