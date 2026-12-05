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
    padding: padding === undefined ? 'var(--stock-spacing-xs) var(--stock-spacing-lg) var(--stock-spacing-lg)' : spacing(theme, padding),
    border: `${theme.rem(1) as unknown as string} solid var(--ui-fieldset-border)`,
    borderRadius: 'var(--stock-radius-default)',
    background: 'var(--ui-fieldset-bg)',
  };
  const caption: CSSProperties = {
    fontSize: 'var(--stock-font-size-sm)',
    color: 'var(--stock-color-text)',
  };
  return (
    <fieldset data-ui={['fieldset', webHook].filter(Boolean).join(' ')} style={box}>
      <legend style={caption}>{legend}</legend>
      {children}
    </fieldset>
  );
}
