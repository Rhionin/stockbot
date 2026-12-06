import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { PaneHost } from './PaneHost';
import { ProductLink } from './ProductLink';

function Host() {
  const location = useLocation();
  const navigate = useNavigate();
  return <>
    <output data-testid="url">{location.pathname}{location.search}</output>
    <ProductLink itemId="a">A</ProductLink>
    <ProductLink itemId="b">B</ProductLink>
    <ProductLink>Missing</ProductLink>
    <button onClick={() => void navigate(-1)}>Back</button>
  </>;
}

describe('ProductLink', () => {
  it('opens a host-relative item, replaces a second item, and leaves missing items plain', () => {
    render(<MemoryRouter initialEntries={['/shopping?filter=low']}><PaneHost><Host /></PaneHost></MemoryRouter>);
    expect(screen.getByText('Missing').tagName).toBe('SPAN');
    fireEvent.click(screen.getByRole('link', { name: 'A' }));
    expect(screen.getByTestId('url')).toHaveTextContent('/shopping?filter=low&item=a');
    fireEvent.click(screen.getByRole('link', { name: 'B' }));
    expect(screen.getByTestId('url')).toHaveTextContent('/shopping?filter=low&item=b');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('url')).toHaveTextContent('/shopping?filter=low');
  });
});
