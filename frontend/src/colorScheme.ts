const ATTRIBUTE = 'data-mantine-color-scheme';
const STORAGE_KEY = 'mantine-color-scheme-value';

function pinnedScheme(): 'light' | 'dark' | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Sets the scheme attribute that every theme variable keys off, from the system
 * setting (or a "light" or "dark" stored under `mantine-color-scheme-value`), and keeps it in step. `public/color-scheme.js` does the same before
 * first paint; this covers a page where that script did not load.
 */
export function followSystemColorScheme(root: HTMLElement = document.documentElement): () => void {
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => root.setAttribute(ATTRIBUTE, pinnedScheme() ?? (query.matches ? 'dark' : 'light'));
  apply();
  query.addEventListener('change', apply);
  return () => query.removeEventListener('change', apply);
}
