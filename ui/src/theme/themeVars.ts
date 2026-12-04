// The theme vocabulary shared UI may use. Names are the web app's CSS custom
// properties (Mantine's plus a few of our own), so on the web a component
// reads exactly what the Mantine screens around it read. Native resolves the
// same names to values generated from the web theme (nativeTheme.generated.ts).

export const THEME_COLORS = [
  'teal',
  'red',
  'blue',
  'gray',
  'dark',
  'yellow',
  'orange',
  'green',
  'indigo',
  'amber',
] as const;
export type ThemeColor = (typeof THEME_COLORS)[number];

const colorVariants = [
  'filled',
  'filled-hover',
  'light',
  'light-hover',
  'light-color',
  'text',
  'outline',
  'outline-hover',
] as const;

export const SIZE_KEYS = ['xs', 'sm', 'md', 'lg', 'xl'] as const;
export type SizeKey = (typeof SIZE_KEYS)[number];

export const HEADING_ORDERS = [1, 2, 3, 4, 5, 6] as const;
export type HeadingOrder = (typeof HEADING_ORDERS)[number];

/**
 * Values that differ by color scheme but that Mantine sets with scheme
 * selectors on a component class instead of a variable. Shared UI reads them
 * as variables; on the web they are installed on the root element.
 */
export const SCHEME_VARS = {
  '--ui-alert-message': { light: 'var(--mantine-color-black)', dark: 'var(--mantine-color-white)' },
  '--ui-card-bg': { light: 'var(--mantine-color-white)', dark: 'var(--mantine-color-dark-6)' },
  '--ui-paper-border': { light: 'var(--mantine-color-gray-3)', dark: 'var(--mantine-color-dark-4)' },
  '--ui-input-bd': { light: 'var(--mantine-color-gray-4)', dark: 'var(--mantine-color-dark-4)' },
  '--ui-input-bg': { light: 'var(--mantine-color-white)', dark: 'var(--mantine-color-dark-6)' },
  // index.css moves the dark-scheme focus border to the app's focus ring color.
  '--ui-input-bd-focus': { light: 'var(--mantine-primary-color-filled)', dark: 'var(--stock-focus-ring)' },
  '--ui-button-loading-veil': { light: 'rgba(255, 255, 255, 0.15)', dark: 'rgba(0, 0, 0, 0.15)' },
  // Mantine's Popover/Menu dropdown border, Menu item hover, and Menu divider.
  '--ui-popover-bg': { light: 'var(--mantine-color-white)', dark: 'var(--mantine-color-dark-6)' },
  '--ui-popover-border': { light: 'var(--mantine-color-gray-2)', dark: 'var(--mantine-color-dark-4)' },
  '--ui-menu-item-hover': { light: 'var(--mantine-color-gray-1)', dark: 'var(--mantine-color-dark-4)' },
  // Mantine's Tooltip: dark on light pages, light on dark ones.
  '--ui-tooltip-bg': { light: 'var(--mantine-color-gray-9)', dark: 'var(--mantine-color-gray-2)' },
  '--ui-tooltip-color': { light: 'var(--mantine-color-white)', dark: 'var(--mantine-color-black)' },
  // Mantine's SegmentedControl track, its raised active segment, and the idle label.
  '--ui-segmented-bg': { light: 'var(--mantine-color-gray-1)', dark: 'var(--mantine-color-dark-8)' },
  '--ui-segmented-active': { light: 'var(--mantine-color-white)', dark: 'var(--mantine-color-dark-5)' },
  '--ui-segmented-label': { light: 'var(--mantine-color-gray-7)', dark: 'var(--mantine-color-dark-1)' },
  // Mantine raises the active segment with shadow-xs in the light scheme only.
  '--ui-segmented-shadow': { light: 'var(--mantine-shadow-xs)', dark: 'none' },
  '--ui-segmented-active-label': { light: 'var(--mantine-color-black)', dark: 'var(--mantine-color-white)' },
  // Mantine's Switch track when off, and Table's row borders and striped/hover rows.
  '--ui-switch-track': { light: 'var(--mantine-color-gray-3)', dark: 'var(--mantine-color-dark-5)' },
  '--ui-table-border': { light: 'var(--mantine-color-gray-3)', dark: 'var(--mantine-color-dark-4)' },
  '--ui-table-hover': { light: 'var(--mantine-color-gray-1)', dark: 'var(--mantine-color-dark-5)' },
  '--ui-skeleton': { light: 'var(--mantine-color-gray-3)', dark: 'var(--mantine-color-dark-4)' },
  // Mantine's Tabs: the list's underline and a hovered tab.
  '--ui-tabs-border': { light: 'var(--mantine-color-gray-3)', dark: 'var(--mantine-color-dark-4)' },
  '--ui-tabs-hover': { light: 'var(--mantine-color-gray-0)', dark: 'var(--mantine-color-dark-6)' },
  // Mantine's default Fieldset.
  '--ui-fieldset-border': { light: 'var(--mantine-color-gray-3)', dark: 'var(--mantine-color-dark-4)' },
  '--ui-fieldset-bg': { light: 'var(--mantine-color-white)', dark: 'var(--mantine-color-dark-7)' },
} as const;

export const COLOR_VARS = [
  '--mantine-color-text',
  '--mantine-color-dimmed',
  '--mantine-color-body',
  '--mantine-color-white',
  '--mantine-color-black',
  '--mantine-color-error',
  '--mantine-color-default',
  '--mantine-color-default-hover',
  '--mantine-color-default-color',
  '--mantine-color-default-border',
  '--mantine-color-disabled',
  '--mantine-color-disabled-color',
  '--mantine-color-disabled-border',
  '--mantine-color-placeholder',
  '--mantine-color-success',
  '--mantine-color-anchor',
  '--mantine-primary-color-filled',
  '--mantine-primary-color-filled-hover',
  '--mantine-primary-color-light',
  '--mantine-primary-color-light-hover',
  '--mantine-primary-color-light-color',
  '--mantine-primary-color-contrast',
  '--stock-focus-ring',
  ...(Object.keys(SCHEME_VARS) as (keyof typeof SCHEME_VARS)[]),
  ...THEME_COLORS.flatMap((color) => colorVariants.map((variant) => `--mantine-color-${color}-${variant}` as const)),
] as const;
export type ColorVar = (typeof COLOR_VARS)[number];

/** Lengths in CSS pixels on the web (rem based) and density-independent pixels on native. */
export const LENGTH_VARS = [
  ...SIZE_KEYS.map((key) => `--mantine-spacing-${key}` as const),
  ...SIZE_KEYS.map((key) => `--mantine-font-size-${key}` as const),
  ...SIZE_KEYS.map((key) => `--mantine-radius-${key}` as const),
  '--mantine-radius-default',
  ...HEADING_ORDERS.map((order) => `--mantine-h${order}-font-size` as const),
] as const;
export type LengthVar = (typeof LENGTH_VARS)[number];

/** Unitless numbers: line-height multipliers and font weights. */
export const NUMBER_VARS = [
  '--mantine-line-height',
  ...SIZE_KEYS.map((key) => `--mantine-line-height-${key}` as const),
  ...HEADING_ORDERS.map((order) => `--mantine-h${order}-line-height` as const),
  ...HEADING_ORDERS.map((order) => `--mantine-h${order}-font-weight` as const),
  '--mantine-font-weight-regular',
  '--mantine-font-weight-medium',
  '--mantine-font-weight-bold',
] as const;
export type NumberVar = (typeof NUMBER_VARS)[number];

export type ThemeVar = ColorVar | LengthVar | NumberVar;
