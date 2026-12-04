import { createElement } from 'react';

/** Mantine's checkmark: an SVG sized to 60% of the box and centered in it. */
export function CheckIcon({ color }: { color: string }) {
  return createElement(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: '0 0 10 7',
      fill: 'none',
      'aria-hidden': true,
      style: { position: 'absolute', inset: 0, width: '60%', margin: 'auto', color, pointerEvents: 'none' },
    },
    createElement('path', {
      d: 'M4 4.586L1.707 2.293A1 1 0 1 0 .293 3.707l3 3a.997.997 0 0 0 1.414 0l5-5A1 1 0 1 0 8.293.293L4 4.586z',
      fill: 'currentColor',
      fillRule: 'evenodd',
      clipRule: 'evenodd',
    }),
  );
}
