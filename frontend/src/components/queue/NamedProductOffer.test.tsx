import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { notifyApiSuccess, raiseOfflineBanner } from '@stockbot/shared/contract';
import { NamedProductOffer } from './NamedProductOffer';

const offer = (productId = 'p1', householdId = 'h1') => <NamedProductOffer householdId={householdId} productId={productId} barcode="012345" />;

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { notifyApiSuccess(); });

describe('named product offer', () => {
  it('offers to add the product to Open Food Facts', () => {
    render(offer());
    expect(screen.getByText("You named this. Open Food Facts doesn't know it.")).toBeVisible();
    expect(screen.getByRole('link', { name: 'Add to Open Food Facts ↗' })).toHaveAttribute('href', 'https://world.openfoodfacts.org/product/012345');
  });

  it('Not now hides it for good, across remounts, for that household and product only', () => {
    const { unmount } = render(offer());
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText(/You named this/)).not.toBeInTheDocument();
    unmount();
    const again = render(offer());
    expect(screen.queryByText(/You named this/)).not.toBeInTheDocument();
    again.unmount();
    render(offer('p2'));
    expect(screen.getByText(/You named this/)).toBeVisible();
  });

  it('is not shown while offline', () => {
    act(() => { raiseOfflineBanner(); });
    render(offer());
    expect(screen.queryByText(/You named this/)).not.toBeInTheDocument();
  });
});
