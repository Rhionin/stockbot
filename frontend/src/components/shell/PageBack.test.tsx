import { fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { RouterNavigation } from '../../sharedUi/RouterNavigation';
import { ListViewProvider } from '../inventory/ListViewProvider';
import { PageBack } from './PageBack';

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname + search}</p>;
}

function renderAt(path: string, links: string[] = []) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <RouterNavigation>
        <ListViewProvider>
          {links.map((to) => (
            <Link key={to} to={to}>{`go ${to}`}</Link>
          ))}
          <PageBack />
          <Where />
        </ListViewProvider>
      </RouterNavigation>
    </MemoryRouter>,
  );
}

describe('PageBack', () => {
  it.each([
    ['/inventory/categories/c1', 'Inventory', '/inventory?filter=categories'],
    ['/groups/g1', 'Inventory', '/inventory?filter=groups'],
    ['/groups/g1/history', 'Group', '/groups/g1'],
    ['/settings/categories', 'Settings', '/settings'],
    ['/settings', 'Scan Queue', '/'],
    ['/devices', 'Scan Queue', '/'],
  ])('%s names %s and opens it from a direct visit', (path, label, parent) => {
    renderAt(path);
    const back = screen.getByRole('link', { name: `Back to ${label}` });
    fireEvent.click(back);
    expect(screen.getByTestId('where')).toHaveTextContent(new RegExp(`^${parent.replace('?', '\\?')}$`));
  });

  it('goes back one entry when the previous page was the parent', () => {
    renderAt('/inventory?q=marker', ['/groups/g1']);
    fireEvent.click(screen.getByRole('link', { name: 'go /groups/g1' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/groups/g1');
    fireEvent.click(screen.getByRole('link', { name: 'Back to Inventory' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/inventory?q=marker');
  });

  it('opens the parent as a new entry when the previous page was not the parent', () => {
    renderAt('/history', ['/groups/g1/history']);
    fireEvent.click(screen.getByRole('link', { name: 'go /groups/g1/history' }));
    fireEvent.click(screen.getByRole('link', { name: 'Back to Group' }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/groups\/g1$/);
    fireEvent.click(screen.getByRole('link', { name: 'Back to Inventory' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/inventory?filter=groups');
  });

  it.each(['/', '/inventory', '/history', '/shopping'])('%s has no back control', (path) => {
    renderAt(path);
    expect(screen.queryByRole('link', { name: /^Back to / })).not.toBeInTheDocument();
  });
});
