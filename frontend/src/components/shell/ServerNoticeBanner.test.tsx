import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { notifyApiSuccess, OFFLINE_SENTENCE, raiseOfflineBanner } from '@stockbot/shared/contract';
import { HouseholdGate } from '../auth/HouseholdGate';
import { ServerNoticeBanner } from './ServerNoticeBanner';

const authNotConfigured = JSON.parse(
  readFileSync(join(process.cwd(), '../testdata/contract/auth_not_configured.json'), 'utf8'),
) as { code: string };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function painted(color: string): string {
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  if (!match) return color.trim().toLowerCase();
  const hex = match.slice(1, 4).map((channel) => Number(channel).toString(16).padStart(2, '0')).join('');
  return `#${hex}`;
}

describe('server notice banner', () => {
  afterEach(() => {
    notifyApiSuccess();
    vi.unstubAllGlobals();
    window.history.pushState({}, '', '/');
  });

  it('uses the pale red alert: tint, #EF4444 edge, dark text', () => {
    raiseOfflineBanner();
    render(
      <ServerNoticeBanner />,
    );
    const alert = screen.getByRole('alert');
    const style = getComputedStyle(alert);
    expect(painted(style.backgroundColor)).toBe('#ffeeee');
    expect(painted(style.borderTopColor)).toBe('#ef4444');
    expect(style.borderTopWidth).toBe('1px');
    const sentence = screen.getByText(OFFLINE_SENTENCE);
    expect(painted(getComputedStyle(sentence).color)).toBe('#000000');
    // The decorative icon has no accessible role, so reach its circle structurally.
    const icon = alert.querySelector('svg circle');
    expect(icon?.getAttribute('stroke')).toBe('#EF4444');
  });

  it('shows the setup banner with a retry on the sign-in screen', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/auth/session')) {
        return Promise.resolve(json({ error: "Sign-in isn't set up yet.", code: authNotConfigured.code }, 503));
      }
      return Promise.reject(new Error(String(input)));
    }));
    render(
      <HouseholdGate>
        <h1>Scan Queue</h1>
      </HouseholdGate>,
    );
    expect(await screen.findByTestId('server-notice-banner')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
