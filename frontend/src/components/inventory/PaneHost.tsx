import type { ReactNode } from 'react';
import { PaneContext } from './paneContext';
import { usePaneNavigation } from './usePaneNavigation';

export function PaneHost({ children }: { children: ReactNode }) {
  const navigation = usePaneNavigation();
  return <PaneContext.Provider value={navigation}>{children}</PaneContext.Provider>;
}
