import type { Theme } from '../theme';
import type { ColorVar, SizeKey, ThemeColor } from '../theme/themeVars';

const LOADER_PX: Record<SizeKey, number> = { xs: 18, sm: 22, md: 36, lg: 44, xl: 58 };

export interface LoaderProps {
  size?: SizeKey | number;
  /** A theme color's filled shade; defaults to the primary filled color. */
  color?: ThemeColor;
  /** A raw theme variable, for loaders that take their parent's ink (a loading button). */
  colorVar?: ColorVar;
  /** An already resolved color (a loading button passes its ink). */
  ink?: string;
  'aria-label'?: string;
  testID?: string;
  webHook?: string;
}

export function loaderPixels(theme: Theme, size: SizeKey | number): number {
  return theme.rem(typeof size === 'number' ? size : LOADER_PX[size]);
}

export function loaderColor(theme: Theme, props: Pick<LoaderProps, 'color' | 'colorVar' | 'ink'>): string {
  if (props.ink) return props.ink;
  if (props.colorVar) return theme.color(props.colorVar);
  return theme.color(props.color ? `--mantine-color-${props.color}-filled` : '--mantine-primary-color-filled');
}
