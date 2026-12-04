import { createContext, useContext } from 'react';
import type { usePaneNavigation } from './usePaneNavigation';

export const PaneContext = createContext<ReturnType<typeof usePaneNavigation> | null>(null);

export function usePaneHost() {
  const host = useContext(PaneContext);
  if (!host) throw new Error('Product links require a pane host');
  return host;
}
