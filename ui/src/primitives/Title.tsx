import type { ReactNode } from 'react';
import { Text as NativeText, type StyleProp, type TextStyle } from 'react-native';
import { useTheme, webProps, webStyle } from '../theme';
import type { HeadingOrder, SizeKey } from '../theme/themeVars';
import { marginStyle, type MarginProps } from './spacing';
import { textColor, type TextColor } from './Text';

export interface TitleProps extends MarginProps {
  children?: ReactNode;
  order?: HeadingOrder;
  /** A body size key keeps the heading's weight and line height, like Mantine. */
  size?: SizeKey;
  c?: TextColor;
  ta?: 'left' | 'center' | 'right';
  id?: string;
  testID?: string;
  style?: StyleProp<TextStyle>;
}

/** Mantine's Title: an h1–h6 in the heading font. */
export function Title({ children, order = 1, size, c, ta, id, testID, style, ...margins }: TitleProps) {
  const theme = useTheme();
  const fontSize = size === undefined
    ? theme.length(`--mantine-h${order}-font-size`)
    : theme.length(`--mantine-font-size-${size}`);
  // index.css colors every h2 with the app text color; other levels inherit.
  const color = c !== undefined ? textColor(theme, c) : order === 2 ? theme.color('--mantine-color-text') : theme.inheritedColor;
  return (
    <NativeText
      role="heading"
      id={id}
      testID={testID}
      {...webProps({ 'aria-level': order })}
      style={[
        headingBase,
        {
          fontSize,
          lineHeight: theme.lineHeight(`--mantine-h${order}-line-height`, fontSize),
          fontWeight: String(theme.number(`--mantine-h${order}-font-weight`)) as TextStyle['fontWeight'],
          color,
          textAlign: ta,
          margin: 0,
        },
        marginStyle(theme, margins),
        style,
      ]}
    >
      {children}
    </NativeText>
  );
}

const headingBase = webStyle({
  display: 'block',
  fontFamily: 'var(--mantine-font-family-headings)',
  whiteSpace: 'normal',
});
