import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { RouterNavigation } from '../../sharedUi/RouterNavigation';
import { ListViewProvider } from '../inventory/ListViewProvider';
import { PageBack } from './PageBack';

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <RouterNavigation>
        <ListViewProvider>
          <PageBack />
          <Where />
        </ListViewProvider>
      </RouterNavigation>
    </MemoryRouter>,
  );
}

describe('PageBack', () => {
  it.each([
    ['/inventory/categories/c1', 'Inventory', '/inventory'],
    ['/groups/g1', 'Inventory', '/inventory'],
    ['/groups/g1/history', 'Group', '/groups/g1'],
    ['/settings/categories', 'Settings', '/settings'],
    ['/settings', 'Scan Queue', '/'],
    ['/devices', 'Scan Queue', '/'],
  ])('%s names %s and opens it from a direct visit', (path, label, parent) => {
    renderAt(path);
    const back = screen.getByRole('link', { name: `Back to ${label}` });
    fireEvent.click(back);
    expect(screen.getByTestId('where')).toHaveTextContent(parent);
  });

  it.each(['/', '/inventory', '/history', '/shopping'])('%s has no back control', (path) => {
    renderAt(path);
    expect(screen.queryByRole('link', { name: /^Back to / })).not.toBeInTheDocument();
  });
});
