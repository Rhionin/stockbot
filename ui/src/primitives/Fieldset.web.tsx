import type { CSSProperties } from 'react';
import { useTheme } from '../theme';
import { spacing } from './spacing';
import type { FieldsetProps } from './fieldsetTypes';

export type { FieldsetProps } from './fieldsetTypes';

/** Mantine's default Fieldset: a real `<fieldset>` whose `<legend>` names the group. */
export function Fieldset({ legend, children, padding, webHook }: FieldsetProps) {
  const theme = useTheme();
  const box: CSSProperties = {
    minWidth: 0,
    padding: padding === undefined ? 'var(--mantine-spacing-xs) var(--mantine-spacing-lg) var(--mantine-spacing-lg)' : spacing(theme, padding),
    border: `${theme.rem(1) as unknown as string} solid var(--ui-fieldset-border)`,
    borderRadius: 'var(--mantine-radius-default)',
    background: 'var(--ui-fieldset-bg)',
  };
  const caption: CSSProperties = {
    fontSize: 'var(--mantine-font-size-sm)',
    color: 'var(--mantine-color-text)',
  };
  return (
    <fieldset data-ui={['fieldset', webHook].filter(Boolean).join(' ')} style={box}>
      <legend style={caption}>{legend}</legend>
      {children}
    </fieldset>
  );
}
