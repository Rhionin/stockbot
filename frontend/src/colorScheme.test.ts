import { afterEach, describe, expect, it, vi } from 'vitest';
import { followSystemColorScheme } from './colorScheme';

function stubSystemScheme(initiallyDark: boolean) {
  let dark = initiallyDark;
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('dark') && dark;
    },
    media: query,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
  return {
    set(next: boolean) {
      dark = next;
      for (const listener of listeners) listener();
    },
    listenerCount: () => listeners.size,
  };
}

afterEach(() => {
  document.documentElement.removeAttribute('data-mantine-color-scheme');
  window.localStorage.removeItem('mantine-color-scheme-value');
});

describe('followSystemColorScheme', () => {
  it('sets the attribute from the system scheme and follows later changes', () => {
    const system = stubSystemScheme(true);
    const stop = followSystemColorScheme();
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'dark');
    system.set(false);
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'light');
    system.set(true);
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'dark');
    stop();
    expect(system.listenerCount()).toBe(0);
  });

  it('stops following once stopped', () => {
    const system = stubSystemScheme(false);
    const stop = followSystemColorScheme();
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'light');
    stop();
    system.set(true);
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'light');
  });

  it('lets a stored light or dark choice win over the system, and ignores anything else', () => {
    stubSystemScheme(false);
    window.localStorage.setItem('mantine-color-scheme-value', 'dark');
    const stop = followSystemColorScheme();
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'dark');
    stop();
    window.localStorage.setItem('mantine-color-scheme-value', 'auto');
    followSystemColorScheme()();
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'light');
  });
});
