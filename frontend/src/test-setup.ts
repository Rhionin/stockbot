// Vitest setup file (configured via vite.config.ts test.setupFiles).
// Extends expect() with jest-dom matchers for component tests.
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { cleanToasts } from '@stockbot/ui/primitives';
import { clearServerNotice } from '@stockbot/shared/contract';
import { resetStage1Client } from './api/client';

// findBy* and waitFor give up after one second by default. Many jsdom files run
// at once on a CI runner, and a render that takes a moment longer than that
// failed the test although the page was about to be right. This only widens how
// long a passing test may wait; a wrong page still fails, at this limit. It
// stays under Vitest's five second test timeout.
configure({ asyncUtilTimeout: 4000 });

// vite.config.ts does not set test.globals, so React Testing Library's
// automatic afterEach cleanup (which relies on a global afterEach) never
// registers. Wire it up explicitly so each test starts with a clean DOM.
// Toasts live in a module-level store, so unmounting the
// <ToastHost /> does not clear them: a toast one test shows would
// otherwise appear in whichever test renders a host next.
afterEach(() => {
  resetStage1Client();
  clearServerNotice();
  cleanToasts();
  cleanup();
});

// React reports a list that repeats a key, or has none, only as a console
// warning, and a repeated key can draw the wrong row. Turn these two into test
// failures so the pull request that adds one cannot pass CI. Other console
// noise (react-native-web's text-node notices, for one) stays a warning.
const reactKeyProblem = /Encountered two children with the same key|Each child in a list should have a unique "key" prop/;
const reportToConsole = console.error.bind(console);
console.error = (...args: unknown[]) => {
  const [format, ...rest] = args;
  if (typeof format === 'string' && reactKeyProblem.test(format)) {
    let next = 0;
    throw new Error(format.replace(/%s/g, () => String(rest[next++])));
  }
  reportToConsole(...args);
};

// jsdom does not implement matchMedia, but shared components and layout
// hooks call it. Stub it so they can render in tests.
if (typeof window.matchMedia !== 'function') {
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
}

// The shared Combobox scrolls the active option into view. jsdom does not
// implement Element.scrollIntoView.
if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

// jsdom does not implement ResizeObserver, which the toast clearance watches.
if (typeof window.ResizeObserver !== 'function') {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
