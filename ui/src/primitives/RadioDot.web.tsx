import { createElement } from 'react';

/** Mantine's radio dot: an SVG circle, so it adds no painted box of its own. */
export function RadioDot({ size, color }: { size: number; color: string }) {
  return createElement(
    'svg',
    { xmlns: 'http://www.w3.org/2000/svg', fill: 'none', viewBox: '0 0 5 5', 'aria-hidden': true, style: {
        width: size,
        height: size,
        display: 'block',
        color,
        // Mantine centers the dot with a sub-pixel translate; so does this.
        position: 'absolute',
        top: '50%',
        left: '50%',
        translate: '-50% -50%',
        pointerEvents: 'none',
      },
    },
    createElement('circle', { cx: '2.5', cy: '2.5', r: '2.5', fill: 'currentColor' }),
  );
}
