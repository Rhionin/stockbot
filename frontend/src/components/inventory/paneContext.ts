import { createContext, useContext, useEffect } from 'react';
import type { usePaneNavigation } from './usePaneNavigation';
import type { InventoryItem, ProductGroup, GroupSuggestion } from '@stockbot/shared/types';
import type { RestockSnapshot } from '../../restock/types';

export interface PaneSequenceItem { itemId: string | null | undefined; name: string }
export interface PaneSequenceRegistration { items: PaneSequenceItem[]; available: string[]; ready: boolean }
export interface PaneStep { itemId: string; name: string }
export interface InventoryPaneSnapshot {
  items: InventoryItem[];
  groups: ProductGroup[];
  suggestions: GroupSuggestion[];
  restock: RestockSnapshot | null;
  offline: boolean;
  knownAt: string;
  loading: boolean;
  error: string;
  onHandChange: (itemId: string, delta: number) => void;
}
export const PaneContext = createContext<(ReturnType<typeof usePaneNavigation> & {
  registerSequence: (registration: PaneSequenceRegistration) => void;
  sequence: PaneStep[] | null;
  available: string[];
  inventory: InventoryPaneSnapshot | null;
  registerInventory: (snapshot: InventoryPaneSnapshot) => void;
}) | null>(null);

export function usePaneHost() {
  const host = useContext(PaneContext);
  if (!host) throw new Error('Product links require a pane host');
  return host;
}

export function usePaneSequence(items: PaneSequenceItem[], available: string[], ready: boolean, enabled = true) {
  const host = useContext(PaneContext);
  const register = host?.registerSequence;
  const serialized = JSON.stringify({ items, available, ready });
  useEffect(() => {
    if (enabled && register) register(JSON.parse(serialized) as PaneSequenceRegistration);
  }, [enabled, register, serialized]);
}
