import { useCallback, useEffect, useState } from 'react';

export type ResourceLoader<T> = () => Promise<T>;

export interface Resource<T> {
  /** The last successful result. It stays while a reload or a new loader runs. */
  data: T | undefined;
  /** Why the last settled request failed; cleared by the next success. */
  error: unknown;
  /** True until the current request has settled. */
  loading: boolean;
  reload: () => void;
}

interface Request<T> {
  load: ResourceLoader<T> | null;
  refreshKey: unknown;
  reloads: number;
}

interface Settled<T> {
  request: Request<T> | null;
  data: T | undefined;
  error: unknown;
}

/**
 * Runs `load` when its identity or `refreshKey` changes or `reload` is called,
 * and ignores answers from requests that a newer one replaced or that finished
 * after unmount. Pass a stable function (a module function or a `useCallback`),
 * or `null` to skip loading. `refreshKey` is for a refetch trigger owned by a
 * parent, such as a counter prop.
 */
export function useResource<T>(load: ResourceLoader<T> | null, refreshKey?: unknown): Resource<T> {
  const [reloads, setReloads] = useState(0);
  const [settled, setSettled] = useState<Settled<T>>({
    request: null,
    data: undefined,
    error: undefined,
  });

  useEffect(() => {
    if (load === null) return undefined;
    const request: Request<T> = { load, refreshKey, reloads };
    let active = true;
    void new Promise<T>((resolve) => {
      resolve(load());
    }).then(
      (data) => {
        if (active) setSettled({ request, data, error: undefined });
      },
      (error: unknown) => {
        if (active) setSettled((previous) => ({ ...previous, request, error }));
      },
    );
    return () => {
      active = false;
    };
  }, [load, refreshKey, reloads]);

  const reload = useCallback(() => {
    setReloads((current) => current + 1);
  }, []);

  const { request } = settled;
  const loading = load !== null && (
    request === null
    || request.load !== load
    || !Object.is(request.refreshKey, refreshKey)
    || request.reloads !== reloads
  );
  return { data: settled.data, error: settled.error, loading, reload };
}
