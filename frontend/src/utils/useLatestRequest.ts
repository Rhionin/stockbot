import { useCallback, useEffect, useRef } from 'react';

/** Reports whether a request is still the newest one and its component is still mounted. */
export type IsLatest = () => boolean;

/**
 * Latest request wins. Call the returned `begin` when a request starts and
 * check the `IsLatest` it returns before applying that request's answer: it
 * turns false once a later `begin` call starts a newer request or the
 * component unmounts. Use one `begin` per kind of request (a list reload, a
 * preview), so one kind never cancels another.
 */
export function useLatestRequest(): () => IsLatest {
  const latest = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latest.current += 1;
    };
  }, []);
  return useCallback(() => {
    latest.current += 1;
    const request = latest.current;
    return () => mounted.current && request === latest.current;
  }, []);
}
