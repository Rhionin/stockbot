import { useImperativeHandle, type Ref, type RefObject } from 'react';

/** What a caller can do with a shared component's ref: move focus to it. */
export interface FocusHandle {
  focus: (options?: { preventScroll?: boolean }) => void;
}

type Focusable = { focus?: (options?: { preventScroll?: boolean }) => void } | null;

/** Points `ref` at a handle that focuses the rendered element. */
export function useFocusHandle(ref: Ref<FocusHandle> | undefined, node: RefObject<unknown>): void {
  useImperativeHandle(ref, () => ({
    focus: (options) => (node.current as Focusable)?.focus?.(options),
  }), [node]);
}
