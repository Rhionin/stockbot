import { createElement } from 'react';

// Mantine's PasswordInput eye icons, as the same SVG.
const EYE = 'M128 56c-80 0-112 72-112 72s32 72 112 72 112-72 112-72-32-72-112-72z';
const SLASH = 'M48 40l160 176M154.91 157.6a40 40 0 01-53.82-59.2M135.53 88.71a40 40 0 0132.3 35.53';
const SLASHED_EYE = 'M208.61 169.1C230.41 149.58 240 128 240 128s-32-72-112-72a126 126 0 00-20.68 1.68M74 68.6C33.23 89.24 16 128 16 128s32 72 112 72a118.05 118.05 0 0054-12.6';

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  strokeWidth: '16',
} as const;

export function VisibilityIcon({ reveal, size, color }: { reveal: boolean; size: number; color: string }) {
  return createElement(
    'svg',
    { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 256 256', style: { width: size, height: size, display: 'block', color } },
    createElement('path', { fill: 'none', d: 'M0 0h256v256H0z' }),
    reveal
      ? [createElement('path', { key: 'slash', ...stroke, d: SLASH }), createElement('path', { key: 'eye', ...stroke, d: SLASHED_EYE })]
      : [createElement('path', { key: 'eye', ...stroke, d: EYE }), createElement('circle', { key: 'pupil', cx: '128', cy: '128', r: '40', ...stroke })],
  );
}
