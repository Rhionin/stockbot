import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useResource, type ResourceLoader } from './useResource';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

const deferred = <T,>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('useResource', () => {
  it('loads once and reports the result', async () => {
    const load = vi.fn(() => Promise.resolve('milk'));
    const { result } = renderHook(() => useResource(load));

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBe('milk');
    expect(result.current.error).toBeUndefined();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('skips loading when the loader is null', () => {
    const { result } = renderHook(() => useResource<string>(null));
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it('keeps the last data when a reload fails and clears the error on the next success', async () => {
    const answers = [deferred<string>(), deferred<string>(), deferred<string>()];
    let call = 0;
    const load = vi.fn(() => answers[call++]!.promise);
    const { result } = renderHook(() => useResource(load));

    await act(async () => { answers[0]!.resolve('first'); await answers[0]!.promise; });
    expect(result.current.data).toBe('first');

    act(() => result.current.reload());
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBe('first');
    const failure = new Error('offline');
    await act(async () => { answers[1]!.reject(failure); await answers[1]!.promise.catch(() => undefined); });
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBe(failure);
    expect(result.current.data).toBe('first');

    act(() => result.current.reload());
    await act(async () => { answers[2]!.resolve('third'); await answers[2]!.promise; });
    expect(result.current.error).toBeUndefined();
    expect(result.current.data).toBe('third');
  });

  it('reports a loader that throws synchronously as an error', async () => {
    const failure = new Error('bad input');
    const load: ResourceLoader<string> = () => { throw failure; };
    const { result } = renderHook(() => useResource(load));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe(failure);
  });

  it('ignores an answer from a request a newer loader replaced', async () => {
    const slow = deferred<string>();
    const fast = deferred<string>();
    const loadA = () => slow.promise;
    const loadB = () => fast.promise;
    const { result, rerender } = renderHook(({ load }) => useResource(load), {
      initialProps: { load: loadA },
    });

    rerender({ load: loadB });
    await act(async () => { fast.resolve('B'); await fast.promise; });
    expect(result.current.data).toBe('B');
    expect(result.current.loading).toBe(false);

    await act(async () => { slow.resolve('A'); await slow.promise; });
    expect(result.current.data).toBe('B');
  });

  it('refetches when the refresh key changes', async () => {
    const load = vi.fn(() => Promise.resolve(1));
    const { result, rerender } = renderHook(({ key }) => useResource(load, key), {
      initialProps: { key: 0 },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));

    rerender({ key: 1 });
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(load).toHaveBeenCalledTimes(2);
  });
});
