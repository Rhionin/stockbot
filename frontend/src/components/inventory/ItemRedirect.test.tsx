import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { ItemRedirect } from './ItemRedirect';

function Destination() {
  const location = useLocation();
  return <output>{location.pathname}{location.search}{location.hash}</output>;
}

describe('legacy item links', () => {
  it.each([
    ['/items/a?filter=low#history', '/inventory?filter=low&item=a#history'],
    ['/inventory/a/history?filter=low', '/inventory?filter=low&item=a#history'],
  ])('redirects %s to the inventory pane', (path, expected) => {
    render(<MemoryRouter initialEntries={[path]}><Routes>
      <Route path="/items/:itemId" element={<ItemRedirect />} />
      <Route path="/inventory/:itemId/history" element={<ItemRedirect history />} />
      <Route path="/inventory" element={<Destination />} />
    </Routes></MemoryRouter>);
    expect(screen.getByText(expected)).toBeInTheDocument();
  });
});
