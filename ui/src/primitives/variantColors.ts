import type { Theme } from '../theme';
import { FILLED_INK } from '../theme/nativeTheme.generated';
import type { ColorVar, ThemeColor } from '../theme/themeVars';

export type Variant = 'filled' | 'light' | 'outline' | 'subtle' | 'default' | 'transparent';

export interface VariantColors {
  background: string;
  hover: string;
  color: string;
  border: string;
}

/**
 * Mantine's defaultVariantColorsResolver for theme colors without a shade,
 * which is how every Stockbot screen names colors. `color` undefined means the
 * primary color (teal).
 */
export function variantColors(theme: Theme, variant: Variant, color: ThemeColor | undefined): VariantColors {
  const v = (suffix: string): string => theme.color(
    (color === undefined ? `--mantine-primary-color-${suffix}` : `--mantine-color-${color}-${suffix}`) as ColorVar,
  );
  const transparent = 'transparent';
  switch (variant) {
    case 'filled':
      return {
        background: v('filled'),
        hover: v('filled-hover'),
        color: theme.color(FILLED_INK[color ?? 'teal'] === 'black' ? '--mantine-color-black' : '--mantine-color-white'),
        border: transparent,
      };
    case 'light':
      return { background: v('light'), hover: v('light-hover'), color: v('light-color'), border: transparent };
    case 'outline':
      return { background: transparent, hover: outlineHover(theme, color), color: outline(theme, color), border: outline(theme, color) };
    case 'subtle':
      return { background: transparent, hover: v('light-hover'), color: v('light-color'), border: transparent };
    case 'transparent':
      return { background: transparent, hover: transparent, color: v('light-color'), border: transparent };
    case 'default':
      return {
        background: theme.color('--mantine-color-default'),
        hover: theme.color('--mantine-color-default-hover'),
        color: theme.color('--mantine-color-default-color'),
        border: theme.color('--mantine-color-default-border'),
      };
  }
}

function outline(theme: Theme, color: ThemeColor | undefined): string {
  return theme.color(`--mantine-color-${color ?? 'teal'}-outline`);
}

function outlineHover(theme: Theme, color: ThemeColor | undefined): string {
  return theme.color(`--mantine-color-${color ?? 'teal'}-outline-hover`);
}
