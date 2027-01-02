import { useEffect, useRef } from 'react';

/**
 * When the page was opened at `hash` (for example `#stores`), scrolls the section that holds
 * the heading with id `headingId` to the top and moves focus to that heading, once. Pass
 * `ready` false while the section still shows a loading state, so focus lands on the heading
 * that stays. The heading needs `tabIndex={-1}`.
 */
export function useFocusOnHash(hash: string, headingId: string, ready = true): void {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current || window.location.hash !== hash) return;
    const heading = document.getElementById(headingId);
    if (heading === null) return;
    done.current = true;
    (heading.closest('section') ?? heading).scrollIntoView();
    heading.focus({ preventScroll: true });
  }, [hash, headingId, ready]);
}
