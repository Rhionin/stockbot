import { useEffect, useLayoutEffect, useRef } from 'react';

interface Entry {
  /** 0 until the entry is on the history; it waits for steps back already under way. */
  depth: number;
  state: 'active' | 'closing' | 'gone';
  dismiss: () => void;
}

// One browser-history entry per open overlay, stacked in open order, so back closes the top one.
const stack: Entry[] = [];
let installed = false;
let knownDepth = 0;
let pendingSteps = 0;
let afterUnwind: (() => void)[] = [];

function currentDepth(): number {
  const state: unknown = window.history.state;
  if (typeof state === 'object' && state !== null && 'stockbotDepth' in state && typeof state.stockbotDepth === 'number') {
    return state.stockbotDepth;
  }
  return 0;
}

function remove(entry: Entry) {
  const index = stack.indexOf(entry);
  if (index >= 0) stack.splice(index, 1);
}

function onPopState() {
  const depth = currentDepth();
  pendingSteps = Math.max(0, pendingSteps - Math.max(0, knownDepth - depth));
  knownDepth = depth;
  const popped = stack.filter((entry) => entry.depth > depth).sort((a, b) => b.depth - a.depth);
  for (const entry of popped) {
    remove(entry);
    const wasActive = entry.state === 'active';
    entry.state = 'gone';
    if (wasActive) entry.dismiss();
  }
  // Back landed on an overlay entry nothing owns: its overlay closed while a route change stacked on top.
  if (depth > 0 && pendingSteps === 0 && !stack.some((entry) => entry.depth >= depth)) {
    pendingSteps += 1;
    window.history.back();
    return;
  }
  if (pendingSteps === 0 && afterUnwind.length > 0) {
    const callbacks = afterUnwind;
    afterUnwind = [];
    for (const callback of callbacks) callback();
  }
}

function push(entry: Entry) {
  const top = stack.at(-1);
  if (top?.state === 'closing') {
    // One overlay replacing another in the same tick: take over its history entry.
    top.state = 'gone';
    stack.pop();
    entry.depth = top.depth;
    stack.push(entry);
    return;
  }
  entry.depth = (top?.depth ?? currentDepth()) + 1;
  stack.push(entry);
  if (!installed) {
    installed = true;
    window.addEventListener('popstate', onPopState);
  }
  const base: unknown = window.history.state;
  const carried = typeof base === 'object' && base !== null ? base : {};
  window.history.pushState({ ...carried, stockbotDepth: entry.depth }, '');
  knownDepth = entry.depth;
}

/** Steps history back to `depth`, then runs `then`. Entries already gone from history are not stepped over. */
function unwind(depth: number, then?: () => void) {
  const steps = currentDepth() - pendingSteps - depth;
  if (steps <= 0) {
    then?.();
    return;
  }
  if (then) afterUnwind.push(then);
  pendingSteps += steps;
  window.history.go(-steps);
}

/**
 * While `opened`, the overlay owns a history entry, so the browser's back gesture or Android's
 * back button (WebView goBack) closes it through `onDismiss` instead of leaving the page.
 * Closing it another way steps its entry back off the history. `closeThen` steps the entry off
 * first and then runs an action, so a route change from inside the overlay lands on the page
 * the overlay was opened from rather than on top of a stray entry.
 */
export function useOverlayHistory(opened: boolean, onDismiss: () => void): { closeThen: (action: () => void) => void } {
  const latest = useRef(onDismiss);
  useLayoutEffect(() => {
    latest.current = onDismiss;
  });
  const entryRef = useRef<Entry | null>(null);

  useEffect(() => {
    if (!opened) return undefined;
    let entry = entryRef.current;
    if (entry?.state === 'closing') {
      entry.state = 'active';
    } else {
      const created: Entry = { depth: 0, state: 'active', dismiss: () => latest.current() };
      entry = created;
      // A step back still under way would land on the new entry, so wait for it.
      if (pendingSteps > 0) {
        afterUnwind.push(() => {
          if (created.state === 'active') push(created);
        });
      } else {
        push(created);
      }
      entryRef.current = created;
    }
    const mine = entry;
    return () => {
      if (mine.state !== 'active') return;
      // StrictMode re-runs this effect at once; the microtask lets that re-run keep the entry.
      mine.state = 'closing';
      queueMicrotask(() => {
        if (mine.state !== 'closing') return;
        mine.state = 'gone';
        remove(mine);
        if (mine.depth > 0) unwind(mine.depth - 1);
      });
    };
  }, [opened]);

  const closeThen = (action: () => void) => {
    const entry = entryRef.current;
    if (entry?.state !== 'active' || entry.depth === 0) {
      action();
      return;
    }
    entry.state = 'gone';
    remove(entry);
    unwind(entry.depth - 1, action);
  };
  return { closeThen };
}
