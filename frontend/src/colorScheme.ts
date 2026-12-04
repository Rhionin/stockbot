const ATTRIBUTE = 'data-mantine-color-scheme';

/**
 * Sets the scheme attribute that every theme variable keys off, from the system
 * setting, and keeps it in step. `public/color-scheme.js` does the same before
 * first paint; this covers a page where that script did not load.
 */
export function followSystemColorScheme(root: HTMLElement = document.documentElement): () => void {
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => root.setAttribute(ATTRIBUTE, query.matches ? 'dark' : 'light');
  apply();
  query.addEventListener('change', apply);
  return () => query.removeEventListener('change', apply);
}
