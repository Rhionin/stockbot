import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavigationProvider } from '@stockbot/ui/primitives';

/** Gives the shared primitives (Anchor `to`, MenuItem `to`) the app's router. Render it inside a Router. */
export function RouterNavigation({ children }: { children?: ReactNode }) {
  const navigate = useNavigate();
  return <NavigationProvider navigate={(to) => void navigate(to)}>{children}</NavigationProvider>;
}
