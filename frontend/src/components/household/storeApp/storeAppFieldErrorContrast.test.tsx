import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { krogerAppCopy } from '@stockbot/shared/krogerAppCopy';
import { KrogerAppSetupModal } from './KrogerAppSetupModal';
import './storeApp.css';


const storeAppCss = readFileSync(join(process.cwd(), 'src/components/household/storeApp/storeApp.css'), 'utf8');

const app = {
  configured: false,
  clientIdLast4: null,
  redirectUri: 'https://app.example/cb',
  modality: 'PICKUP' as const,
  productAccess: 'unknown' as const,
  status: 'not_set_up' as const,
  canManage: true,
};

const renderStep6 = () => {
  render(
    <KrogerAppSetupModal
      opened
      onClose={() => undefined}
      householdId="hh-contrast"
      householdName="Pantry"
      app={app}
      initialStep={6}
      onSaved={() => undefined}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: krogerAppCopy.s6Test }));
  return screen.getByText(krogerAppCopy.vIdEmpty);
};

describe('store app modal field errors', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('unexpected fetch'))));
  });

  it('colors under-field errors with the theme error ink, which themeContract.test.ts holds at 4.6:1 on white', () => {
    const error = renderStep6();
    expect(error.getAttribute('style') ?? '').toContain('var(--stock-color-error)');
  });

  it('swaps the error ink for red-text inside the dialog, which is 4.6:1 on dark paper', () => {
    const error = renderStep6();
    expect(error.closest("[data-ui~='store-app-setup-modal']")).not.toBeNull();
    expect(error.getAttribute('style') ?? '').toContain('--ui-field-error');
    expect(storeAppCss).toMatch(/\[data-ui~='store-app-setup-modal'\]\s*\{\s*--ui-field-error: var\(--stock-color-red-text\);/);
  });

  it('keeps the setup dialog header out of the landmark list', async () => {
    render(
      <>
        <header>Page banner</header>
        <KrogerAppSetupModal
          opened
          onClose={() => undefined}
          householdId="hh-h"
          householdName="Pantry"
          app={app}
          onSaved={() => undefined}
        />
      </>,
    );
    const dialog = await screen.findByRole('dialog', { name: krogerAppCopy.title });
    expect(dialog.querySelector('header')).toBeNull();
    expect(screen.getAllByRole('banner')).toHaveLength(1);
  });
});
