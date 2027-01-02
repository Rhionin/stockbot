import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useLatestRequest } from './useLatestRequest';

describe('useLatestRequest', () => {
  it('keeps only the newest request current', () => {
    const { result } = renderHook(() => useLatestRequest());
    const first = result.current();
    expect(first()).toBe(true);
    const second = result.current();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
  });

  it('keeps each tracker separate', () => {
    const { result } = renderHook(() => ({ list: useLatestRequest(), preview: useLatestRequest() }));
    const list = result.current.list();
    result.current.preview();
    expect(list()).toBe(true);
  });

  it('drops every request once the component unmounts', () => {
    const { result, unmount } = renderHook(() => useLatestRequest());
    const pending = result.current();
    unmount();
    expect(pending()).toBe(false);
  });
});
