import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { usePaneNavigation } from './usePaneNavigation';

function Host() {
  const pane = usePaneNavigation();
  const location = useLocation();
  const navigate = useNavigate();
  return <>
    <output data-testid="url">{location.pathname}{location.search}{location.hash}</output>
    <output data-testid="overlay">{pane.state?.overlay ?? 'none'}</output>
    <button onClick={() => pane.openItem('a')}>Open A</button>
    <button onClick={() => pane.openItem('b')}>Open B</button>
    <button onClick={() => pane.openChild('target')}>Open child</button>
    <button onClick={pane.close}>Close</button>
    <button onClick={() => void navigate(1)}>Forward</button>
  </>;
}

describe('host-relative pane navigation', () => {
  it('preserves the host query, replaces another item, and closes a child first', async () => {
    render(<MemoryRouter initialEntries={['/shopping?filter=low']}><Host /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Open A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open B' }));
    expect(screen.getByTestId('url')).toHaveTextContent('/shopping?filter=low&item=b');
    fireEvent.click(screen.getByRole('button', { name: 'Open child' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByTestId('overlay')).toHaveTextContent('none');
    expect(screen.getByTestId('url')).toHaveTextContent('/shopping?filter=low&item=b');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByTestId('url')).toHaveTextContent('/shopping?filter=low');
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
    await waitFor(() => expect(screen.getByTestId('url')).toHaveTextContent('/shopping?filter=low&item=b'));
  });
});
