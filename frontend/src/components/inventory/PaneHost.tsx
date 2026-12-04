import type { ReactNode } from 'react';
import { PaneContext } from './paneContext';
import { usePaneNavigation } from './usePaneNavigation';
import { SharedItemPane } from './SharedItemPane';

export function PaneHost({ children, showPane = false }: { children: ReactNode; showPane?: boolean }) {
  const navigation = usePaneNavigation();
  return <PaneContext.Provider value={navigation}>{children}{showPane && <SharedItemPane />}</PaneContext.Provider>;
}
