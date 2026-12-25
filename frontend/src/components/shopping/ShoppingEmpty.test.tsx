import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { installFakeBackend } from '../../test/fakeBackend';
import { ShoppingListPage } from './ShoppingListPage';

describe('empty shopping list', () => {
  it('offers a first line and a way to Inventory', async () => {
    installFakeBackend()
      .on('GET', '/api/providers', [])
      .on('GET', '/api/shopping-list', []);
    render(<MemoryRouter><ShoppingListPage /></MemoryRouter>);

    expect(await screen.findByRole('link', { name: 'Go to Inventory' })).toHaveAttribute('href', '/inventory');
    expect(screen.queryByLabelText('Pantry item')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add the first item' }));
    expect(await screen.findByLabelText('Pantry item')).toBeInTheDocument();
  });
});
