import type { Theme } from '../theme';
import { SIZE_KEYS, type SizeKey } from '../theme/themeVars';

/** Mantine spacing: a theme key, or design pixels converted like Mantine's rem(). */
export type Spacing = SizeKey | number;

export function spacing(theme: Theme, value: Spacing | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'number') return value === 0 ? 0 : theme.rem(value);
  if ((SIZE_KEYS as readonly string[]).includes(value)) return theme.length(`--mantine-spacing-${value}`);
  return undefined;
}

export interface MarginProps {
  m?: Spacing;
  mt?: Spacing;
  mb?: Spacing;
  ml?: Spacing;
  mr?: Spacing;
  mx?: Spacing;
  my?: Spacing;
}

export function marginStyle(theme: Theme, props: MarginProps) {
  const style: Record<string, number> = {};
  const set = (key: string, value: Spacing | undefined) => {
    const resolved = spacing(theme, value);
    if (resolved !== undefined) style[key] = resolved;
  };
  set('margin', props.m);
  set('marginVertical', props.my);
  set('marginHorizontal', props.mx);
  set('marginTop', props.mt);
  set('marginBottom', props.mb);
  set('marginLeft', props.ml);
  set('marginRight', props.mr);
  return style;
}
