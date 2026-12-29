// The theme vocabulary shared UI may use. Names are the web app's CSS custom
// properties (--stock-*, defined in theme.css), so on the web a component
// reads what the stylesheet resolves for the active scheme. Native resolves the
// same names to the values in nativeTheme.ts.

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
 * Values that differ by color scheme but that a component class sets with scheme
 * selectors instead of a variable. Shared UI reads them
 * as variables; on the web they are installed on the root element.
 */
export const SCHEME_VARS = {
  '--ui-alert-message': { light: 'var(--stock-color-black)', dark: 'var(--stock-color-white)' },
  '--ui-card-bg': { light: 'var(--stock-color-white)', dark: 'var(--stock-color-dark-6)' },
  '--ui-paper-border': { light: 'var(--stock-color-gray-3)', dark: 'var(--stock-color-dark-4)' },
  // Raw hex on purpose: no gray token reaches 3:1 against the gray-1 bin well; fieldContrast.test.ts locks it.
  '--ui-input-bd': { light: '#7b838b', dark: 'var(--stock-color-dark-2)' },
  '--ui-input-bg': { light: 'var(--stock-color-white)', dark: 'var(--stock-color-dark-6)' },
  // index.css moves the dark-scheme focus border to the app's focus ring color.
  '--ui-input-bd-focus': { light: 'var(--stock-primary-color-filled)', dark: 'var(--stock-focus-ring)' },
  '--ui-button-loading-veil': { light: 'rgba(255, 255, 255, 0.15)', dark: 'rgba(0, 0, 0, 0.15)' },
  // Mantine's Popover/Menu dropdown border, Menu item hover, and Menu divider.
  '--ui-popover-bg': { light: 'var(--stock-color-white)', dark: 'var(--stock-color-dark-6)' },
  '--ui-popover-border': { light: 'var(--stock-color-gray-2)', dark: 'var(--stock-color-dark-4)' },
  '--ui-menu-item-hover': { light: 'var(--stock-color-gray-1)', dark: 'var(--stock-color-dark-4)' },
  // Mantine's Tooltip: dark on light pages, light on dark ones.
  '--ui-tooltip-bg': { light: 'var(--stock-color-gray-9)', dark: 'var(--stock-color-gray-2)' },
  '--ui-tooltip-color': { light: 'var(--stock-color-white)', dark: 'var(--stock-color-black)' },
  // Mantine's SegmentedControl track, its raised active segment, and the idle label.
  '--ui-segmented-bg': { light: 'var(--stock-color-gray-1)', dark: 'var(--stock-color-dark-8)' },
  '--ui-segmented-active': { light: 'var(--stock-color-white)', dark: 'var(--stock-color-dark-5)' },
  '--ui-segmented-label': { light: 'var(--stock-color-gray-7)', dark: 'var(--stock-color-dark-1)' },
  // Mantine raises the active segment with shadow-xs in the light scheme only.
  '--ui-segmented-shadow': { light: 'var(--stock-shadow-xs)', dark: 'none' },
  '--ui-segmented-active-label': { light: 'var(--stock-color-black)', dark: 'var(--stock-color-white)' },
  // Mantine's Switch track when off, and Table's row borders and striped/hover rows.
  '--ui-switch-track': { light: 'var(--stock-color-gray-3)', dark: 'var(--stock-color-dark-5)' },
  '--ui-table-border': { light: 'var(--stock-color-gray-3)', dark: 'var(--stock-color-dark-4)' },
  '--ui-table-hover': { light: 'var(--stock-color-gray-1)', dark: 'var(--stock-color-dark-5)' },
  '--ui-skeleton': { light: 'var(--stock-color-gray-3)', dark: 'var(--stock-color-dark-4)' },
  // Mantine's Tabs: the list's underline and a hovered tab.
  '--ui-tabs-border': { light: 'var(--stock-color-gray-3)', dark: 'var(--stock-color-dark-4)' },
  '--ui-tabs-hover': { light: 'var(--stock-color-gray-0)', dark: 'var(--stock-color-dark-6)' },
  // Mantine's default Fieldset.
  '--ui-fieldset-border': { light: 'var(--stock-color-gray-3)', dark: 'var(--stock-color-dark-4)' },
  '--ui-fieldset-bg': { light: 'var(--stock-color-white)', dark: 'var(--stock-color-dark-7)' },
} as const;

export const COLOR_VARS = [
  '--stock-color-text',
  '--stock-color-dimmed',
  '--stock-color-body',
  '--stock-color-white',
  '--stock-color-black',
  '--stock-color-error',
  '--stock-color-default',
  '--stock-color-default-hover',
  '--stock-color-default-color',
  '--stock-color-default-border',
  '--stock-color-disabled',
  '--stock-color-disabled-color',
  '--stock-color-disabled-border',
  '--stock-color-placeholder',
  '--stock-color-success',
  '--stock-color-anchor',
  '--stock-primary-color-filled',
  '--stock-primary-color-filled-hover',
  '--stock-primary-color-light',
  '--stock-primary-color-light-hover',
  '--stock-primary-color-light-color',
  '--stock-primary-color-contrast',
  '--stock-focus-ring',
  ...(Object.keys(SCHEME_VARS) as (keyof typeof SCHEME_VARS)[]),
  ...THEME_COLORS.flatMap((color) => colorVariants.map((variant) => `--stock-color-${color}-${variant}` as const)),
] as const;
export type ColorVar = (typeof COLOR_VARS)[number];

/** Lengths in CSS pixels on the web (rem based) and density-independent pixels on native. */
export const LENGTH_VARS = [
  ...SIZE_KEYS.map((key) => `--stock-spacing-${key}` as const),
  ...SIZE_KEYS.map((key) => `--stock-font-size-${key}` as const),
  ...SIZE_KEYS.map((key) => `--stock-radius-${key}` as const),
  '--stock-radius-default',
  ...HEADING_ORDERS.map((order) => `--stock-h${order}-font-size` as const),
] as const;
export type LengthVar = (typeof LENGTH_VARS)[number];

/** Unitless numbers: line-height multipliers and font weights. */
export const NUMBER_VARS = [
  '--stock-line-height',
  ...SIZE_KEYS.map((key) => `--stock-line-height-${key}` as const),
  ...HEADING_ORDERS.map((order) => `--stock-h${order}-line-height` as const),
  ...HEADING_ORDERS.map((order) => `--stock-h${order}-font-weight` as const),
  '--stock-font-weight-regular',
  '--stock-font-weight-medium',
  '--stock-font-weight-bold',
] as const;
export type NumberVar = (typeof NUMBER_VARS)[number];

export type ThemeVar = ColorVar | LengthVar | NumberVar;
