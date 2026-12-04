import { createContext, useContext, type ReactNode } from 'react';

/** Moves to an in-app path. The web app wires this to its router; Android to its navigator. */
export type Navigate = (to: string) => void;

const NavigationContext = createContext<Navigate | null>(null);

export function NavigationProvider({ navigate, children }: { navigate: Navigate; children?: ReactNode }) {
  return <NavigationContext.Provider value={navigate}>{children}</NavigationContext.Provider>;
}

/** The app's navigate, or null outside a NavigationProvider (a plain link then reloads the page). */
export function useAppNavigate(): Navigate | null {
  return useContext(NavigationContext);
}
