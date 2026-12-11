import { createContext, useContext, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { ListViewSnapshot } from './listViewState';

export interface ListViewApi {
  peek: (now?: number) => ListViewSnapshot | null;
  save: (view: ListViewSnapshot) => void;
  consume: () => void;
  rememberedUrl: (fallback: string, now?: number) => string;
  resetNonce: number;
  requestReset: () => void;
  readHost: (key: string) => string | boolean | null;
  saveHost: (key: string, value: string | boolean) => void;
}

export const emptyListView: ListViewApi = {
  peek: () => null,
  save: () => {},
  consume: () => {},
  rememberedUrl: (fallback) => fallback,
  resetNonce: 0,
  requestReset: () => {},
  readHost: () => null,
  saveHost: () => {},
};

export const ListViewContext = createContext<ListViewApi>(emptyListView);

export function useListView(): ListViewApi {
  return useContext(ListViewContext);
}

export function useRememberedHostState<T extends string | boolean>(key: string, initial: T, enabled = true): [T, Dispatch<SetStateAction<T>>] {
  const { readHost, saveHost } = useListView();
  const [value, setValue] = useState<T>(() => {
    const saved = enabled ? readHost(key) : null;
    return typeof saved === typeof initial ? saved as T : initial;
  });
  useEffect(() => { if (enabled) saveHost(key, value); }, [enabled, key, saveHost, value]);
  return [value, setValue];
}
