import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { PaneHost } from './PaneHost';
import { ProductLink } from './ProductLink';
import { usePaneHost, usePaneSequence } from './paneContext';

function Host() {
  const [filtered, setFiltered] = useState(false);
  const host = usePaneHost();
  const all = [{ itemId: 'a', name: 'A' }, { itemId: 'b', name: 'B' }, { itemId: 'a', name: 'duplicate' }, { itemId: null, name: 'none' }, { itemId: 'c', name: 'C' }];
  usePaneSequence(filtered ? all.slice(4) : all, ['a', 'b', 'c'], true);
  return <>
    <ProductLink itemId="a">A</ProductLink>
    <ProductLink itemId="b">B</ProductLink>
    <button onClick={() => setFiltered(true)}>Filter</button>
    <button onClick={host.close}>Close</button>
    <output data-testid="sequence">{host.sequence?.map((item) => item.itemId).join(',') ?? 'closed'}</output>
  </>;
}

describe('pane sequence', () => {
  it.each(['/inventory', '/', '/history', '/groups/group-1/history', '/shopping', '/groups/group-1', '/inventory/categories/category-1'])(
    'captures visible order once for %s, dropping missing IDs and duplicates', async (path) => {
    render(<MemoryRouter initialEntries={[path]}><PaneHost><Host /></PaneHost></MemoryRouter>);
    fireEvent.click(screen.getByRole('link', { name: 'A' }));
    await waitFor(() => expect(screen.getByTestId('sequence')).toHaveTextContent('a,b,c'));
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(screen.getByTestId('sequence')).toHaveTextContent('a,b,c');
    fireEvent.click(screen.getByRole('link', { name: 'B' }));
    expect(screen.getByTestId('sequence')).toHaveTextContent('a,b,c');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.getByTestId('sequence')).toHaveTextContent('closed'));
  });

  it('returns focus to the opening link after close, but not when the user already moved focus', async () => {
    render(<MemoryRouter initialEntries={['/inventory']}><PaneHost><Host /></PaneHost></MemoryRouter>);
    const frame = () => new Promise<void>((resolve) => { window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())); });
    fireEvent.click(screen.getByRole('link', { name: 'A' }));
    await waitFor(() => expect(screen.getByTestId('sequence')).toHaveTextContent('a,b,c'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'A' })).toHaveFocus());

    fireEvent.click(screen.getByRole('link', { name: 'A' }));
    await waitFor(() => expect(screen.getByTestId('sequence')).toHaveTextContent('a,b,c'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    screen.getByRole('button', { name: 'Filter' }).focus();
    await frame();
    expect(screen.getByRole('button', { name: 'Filter' })).toHaveFocus();
  });
});
