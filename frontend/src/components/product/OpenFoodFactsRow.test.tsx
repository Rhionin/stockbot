import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenFoodFactsRow } from './OpenFoodFactsRow';
import { openFoodFactsBarcode, type OffProduct } from './offProduct';

const renderRow = (product: OffProduct, barcode = '012345') => render(<OpenFoodFactsRow product={product} barcode={barcode} />);
const linkHref = (name: string) => screen.getByRole('link', { name }).getAttribute('href');

afterEach(() => { vi.unstubAllGlobals(); });

describe('Open Food Facts row', () => {
  it('links to the product page when the product came from Open Food Facts with a photo', () => {
    renderRow({ source: 'external', externalSource: 'openfoodfacts', imageUrl: 'https://img/x.jpg' });
    expect(screen.getByText('From Open Food Facts')).toBeVisible();
    expect(linkHref('View on Open Food Facts ↗')).toBe('https://world.openfoodfacts.org/product/012345');
    expect(screen.getByRole('link', { name: 'View on Open Food Facts ↗' })).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(screen.queryByRole('button', { name: 'Copy barcode' })).not.toBeInTheDocument();
    expect(screen.getByText("Opens world.openfoodfacts.org. You'll sign in there.")).toBeVisible();
  });

  it('uses the matching Facts site for the product source', () => {
    renderRow({ source: 'external', externalSource: 'openbeautyfacts', imageUrl: 'https://img/x.jpg' });
    expect(screen.getByText('From Open Beauty Facts')).toBeVisible();
    expect(linkHref('View on Open Beauty Facts ↗')).toBe('https://world.openbeautyfacts.org/product/012345');
  });

  it('asks for a front photo when the external product has none', () => {
    renderRow({ source: 'external', externalSource: 'openpetfoodfacts' });
    expect(screen.getByText('Missing a front photo on Open Pet Food Facts.')).toBeVisible();
    expect(linkHref('Add a photo on Open Pet Food Facts ↗')).toBe('https://world.openpetfoodfacts.org/product/012345');
    expect(screen.getByRole('button', { name: 'Copy barcode' })).toBeVisible();
  });

  it('invites adding a product the household typed in', () => {
    renderRow({ source: 'user' });
    expect(screen.getByText('Not in Open Food Facts yet. Adding it helps everyone who scans it.')).toBeVisible();
    expect(linkHref('Add it on Open Food Facts ↗')).toBe('https://world.openfoodfacts.org/product/012345');
  });

  it('confirms Copy barcode', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    renderRow({ source: 'user' });
    fireEvent.click(screen.getByRole('button', { name: 'Copy barcode' }));
    expect(await screen.findByText('Copied')).toBeVisible();
    expect(writeText).toHaveBeenCalledWith('012345');
  });

  it('says so when the clipboard refuses', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    renderRow({ source: 'user' });
    fireEvent.click(screen.getByRole('button', { name: 'Copy barcode' }));
    expect(await screen.findByText("Couldn't copy. Select the barcode and copy it.")).toBeVisible();
    expect(screen.queryByText('Copied')).not.toBeInTheDocument();
  });
});

describe('openFoodFactsBarcode', () => {
  it('gives no barcode, so no row, without a barcode', () => {
    expect(openFoodFactsBarcode({ source: 'user' }, [])).toBeNull();
    expect(openFoodFactsBarcode({ source: 'user' }, null)).toBeNull();
    expect(openFoodFactsBarcode({ source: 'user' }, ['999'])).toBe('999');
  });
});
