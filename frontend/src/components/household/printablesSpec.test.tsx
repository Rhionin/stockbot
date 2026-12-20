import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { formatPairingCode } from '@stockbot/shared/contract';
import { PAIRING_SCANNER_SCREEN_FALLBACK, pairingScannerScreenFallback } from './kitCopy456';
import { SetupKitPrintSheet } from './setupKitPrintSheet';
import { WallKitPrintSheet } from './wallKitPrintSheet';
import './kitPrint.css';

const MM_PER_CSS_PX = 25.4 / 96;
const MIN_X_MM = 0.375;
const PAIRING = formatPairingCode('23456789');

function assertBarcodeSpec(root: ParentNode) {
  for (const svg of root.querySelectorAll('svg[data-barcode]')) {
    const barModules = Number(svg.getAttribute('data-modules'));
    const totalModules = Number(svg.getAttribute('data-total-modules') ?? barModules);
    const widthAttr = svg.getAttribute('width')!;
    const widthMm = widthAttr.endsWith('mm') ? parseFloat(widthAttr) : parseFloat(widthAttr) * MM_PER_CSS_PX;
    expect(widthMm / totalModules).toBeGreaterThanOrEqual(MIN_X_MM);
    const block = svg.closest('.printable-barcode-block');
    expect(block).not.toBeNull();
    const moduleMm = Number(block!.getAttribute('data-module-mm'));
    const quietMm = Number(block!.getAttribute('data-quiet-mm'));
    expect(quietMm).toBeGreaterThanOrEqual(Math.max(6, 10 * moduleMm));
    const heightAttr = svg.getAttribute('height')!;
    const heightMm = heightAttr.endsWith('mm') ? parseFloat(heightAttr) : parseFloat(heightAttr) * MM_PER_CSS_PX;
    expect(heightMm).toBeGreaterThanOrEqual(15);
    expect(svg.getAttribute('shape-rendering')).toBe('crispEdges');
    expect([...svg.querySelectorAll('rect')].every((rect) => rect.getAttribute('fill') === '#000000')).toBe(true);
    expect(svg.nextElementSibling?.textContent).toBe(svg.getAttribute('data-value'));
    const firstRect = svg.querySelector('rect');
    expect(Number(firstRect?.getAttribute('x'))).toBeGreaterThanOrEqual(10);
  }
  expect(root.querySelector('.pairing-qr, [aria-label^="QR code"]')).toBeNull();
}

describe('kit printables spec (#454 / #456 B16–B18)', () => {
  it('setup sheet barcodes meet module sizing and omit QR / Setup B', () => {
    const { container } = render(
      <div className="kit-print-root" data-printing="true">
        <SetupKitPrintSheet
          householdName="Test Household"
          barcodeValue={PAIRING}
          expiresAt="2099-06-15T14:05:00.000Z"
          wallSettings={{ inactivityRevertSeconds: 300, defaultDirection: 'stock_out' }}
        />
      </div>,
    );
    const root = container.querySelector('.kit-print-root')!;
    assertBarcodeSpec(root);
    expect(root.textContent).not.toMatch(/%%SpecCode99|Symcode|Setup B/);
    expect(screen.getByText(/Connect your scanner/)).toBeVisible();
    expect(root.querySelector('.kit-print-ruler-caption')).not.toBeNull();
  });

  it('#556 fallback on setup sheet is spec §2a exact text', () => {
    expect(pairingScannerScreenFallback()).toBe(PAIRING_SCANNER_SCREEN_FALLBACK);
    const { container } = render(
      <div className="kit-print-root" data-printing="true">
        <SetupKitPrintSheet
          householdName="Synthetic Household"
          barcodeValue={PAIRING}
          expiresAt="2099-06-15T14:05:00.000Z"
          wallSettings={{ inactivityRevertSeconds: 300, defaultDirection: 'stock_out' }}
        />
      </div>,
    );
    expect(container.textContent).toContain(PAIRING_SCANNER_SCREEN_FALLBACK);
  });

  it('#556 C-7: default Stock in places Goes back on the Stock out panel', () => {
    const { container } = render(
      <div className="kit-print-root" data-printing="true">
        <SetupKitPrintSheet
          householdName="Synthetic Household"
          barcodeValue={PAIRING}
          expiresAt="2099-06-15T14:05:00.000Z"
          wallSettings={{ inactivityRevertSeconds: 300, defaultDirection: 'stock_in' }}
        />
      </div>,
    );
    const outPanel = container.querySelector('.kit-wall-panel-out');
    const inPanel = container.querySelector('.kit-wall-panel-in');
    expect(outPanel?.textContent).toMatch(/Goes back to Stock in/);
    expect(inPanel?.textContent).not.toMatch(/Goes back to/);
    expect(inPanel?.textContent).toMatch(/This is the normal mode/);
  });

  it('standalone wall sheet barcodes meet module sizing', () => {
    const { container } = render(
      <div className="kit-print-root" data-printing="true">
        <WallKitPrintSheet settings={{ inactivityRevertSeconds: 180, defaultDirection: 'stock_out' }} />
      </div>,
    );
    assertBarcodeSpec(container.querySelector('.kit-print-root')!);
  });
});
