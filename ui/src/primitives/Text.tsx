import type { ReactNode } from 'react';
import { Text as NativeText, type StyleProp, type TextStyle } from 'react-native';
import { useTheme, webProps, webStyle, type Theme } from '../theme';
import type { ColorVar, SizeKey, ThemeColor } from '../theme/themeVars';
import { marginStyle, type MarginProps } from './spacing';

export type TextColor = 'dimmed' | 'inherit' | ThemeColor;

export function textColor(theme: Theme, c: TextColor | undefined): string | undefined {
  if (c === undefined || c === 'inherit') return theme.inheritedColor;
  const name: ColorVar = c === 'dimmed' ? '--mantine-color-dimmed' : `--mantine-color-${c}-text`;
  return theme.color(name);
}

export interface TextProps extends MarginProps {
  children?: ReactNode;
  size?: SizeKey;
  c?: TextColor;
  fw?: number;
  ta?: 'left' | 'center' | 'right';
  /** Single line with an ellipsis. */
  truncate?: boolean;
  /** Renders a block (`div`) on the web instead of a paragraph. */
  block?: boolean;
  id?: string;
  'aria-label'?: string;
  'aria-hidden'?: boolean;
  'aria-live'?: 'polite' | 'assertive' | 'off';
  role?: 'note' | 'status' | 'alert';
  /** Web tooltip; native ignores it. */
  title?: string;
  testID?: string;
  style?: StyleProp<TextStyle>;
}

/** Mantine's Text: a paragraph at a theme size that inherits color unless `c` is set. */
export function Text({
  children,
  size = 'md',
  c,
  fw,
  ta,
  truncate,
  block,
  id,
  role,
  title,
  testID,
  style,
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
  'aria-live': ariaLive,
  ...margins
}: TextProps) {
  const theme = useTheme();
  const fontSize = theme.length(`--mantine-font-size-${size}`);
  return (
    <NativeText
      id={id}
      testID={testID}
      role={role}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden}
      aria-live={ariaLive}
      numberOfLines={truncate ? 1 : undefined}
      {...webProps({ role: role ?? (block ? undefined : 'paragraph'), title })}
      style={[
        textBase,
        {
          fontSize,
          lineHeight: theme.lineHeight(`--mantine-line-height-${size}`, fontSize),
          fontWeight: fw === undefined ? undefined : (String(fw) as TextStyle['fontWeight']),
          color: textColor(theme, c),
          textAlign: ta,
        },
        marginStyle(theme, margins),
        style,
      ]}
    >
      {children}
    </NativeText>
  );
}

/** What a Mantine paragraph gets from the page: block flow and inherited font. */
export const textBase = webStyle({
  display: 'block',
  fontFamily: 'inherit',
  fontWeight: 'var(--mantine-font-weight-regular)',
  whiteSpace: 'normal',
});
