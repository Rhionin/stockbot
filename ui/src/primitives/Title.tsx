import { useRef, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Text as NativeText, type StyleProp, type TextStyle } from 'react-native';
import { useDomAttributes, useTheme, webHookProps, webProps, webStyle } from '../theme';
import { useFocusHandle, type FocusHandle } from './focusHandle';
import type { HeadingOrder, SizeKey } from '../theme/themeVars';
import { marginStyle, type MarginProps } from './spacing';
import { textColor, type TextColor } from './Text';

export interface TitleProps extends MarginProps {
  children?: ReactNode;
  order?: HeadingOrder;
  /**
   * A heading key (`h3`) takes that heading's size, weight, and line height. A
   * body size key keeps this order's weight and line height, like Mantine.
   */
  size?: SizeKey | `h${HeadingOrder}`;
  /** Mantine's fz: font size in design pixels, scaled like rem(). */
  fz?: number;
  /** Mantine's lh: a unitless line-height multiplier. */
  lh?: number;
  c?: TextColor;
  ta?: 'left' | 'center' | 'right';
  id?: string;
  testID?: string;
  /** Web-only: focus management (e.g. `-1` after closing a sheet). */
  tabIndex?: number;
  /** Web-only CSS hook (`data-ui`); see webHookProps. */
  webHook?: string;
  /** Focus the heading from code (a step change moves focus to it). */
  ref?: Ref<FocusHandle>;
  /** Focusable from code but not in the tab order (`tabIndex=-1`). */
  focusable?: boolean;
  style?: StyleProp<TextStyle>;
}

/** Mantine's Title: an h1–h6 in the heading font. */
export function Title({
  children, order = 1, size, fz, lh, c, ta, id, testID, tabIndex, webHook, style, ref, focusable = false, ...margins
}: TitleProps) {
  const theme = useTheme();
  const node = useRef<ComponentRef<typeof NativeText>>(null);
  useFocusHandle(ref, node);
  useDomAttributes(node, {
    tabindex: tabIndex !== undefined ? String(tabIndex) : focusable ? '-1' : undefined,
  });
  const scale: HeadingOrder = size !== undefined && size.startsWith('h') ? (Number(size.slice(1)) as HeadingOrder) : order;
  const fontSize = fz !== undefined
    ? theme.rem(fz)
    : size === undefined || size.startsWith('h')
      ? theme.length(`--mantine-h${scale}-font-size`)
      : theme.length(`--mantine-font-size-${size as SizeKey}`);
  // index.css colors every h2 with the app text color; other levels inherit.
  const color = c !== undefined ? textColor(theme, c) : order === 2 ? theme.color('--mantine-color-text') : theme.inheritedColor;
  return (
    <NativeText
      ref={node}
      role="heading"
      id={id}
      testID={testID}
      {...webHookProps(webHook)}
      {...webProps({ 'aria-level': order })}
      style={[
        headingBase,
        {
          fontSize,
          lineHeight: lh !== undefined ? theme.multiple(lh, fontSize) : theme.lineHeight(`--mantine-h${scale}-line-height`, fontSize),
          fontWeight: String(theme.number(`--mantine-h${scale}-font-weight`)) as TextStyle['fontWeight'],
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
