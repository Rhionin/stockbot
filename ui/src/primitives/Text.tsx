import { useRef, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Text as NativeText, type StyleProp, type TextStyle } from 'react-native';
import { type Theme, useDomAttributes, useTheme, webHookProps, webProps, webStyle } from '../theme';
import { useFocusHandle, type FocusHandle } from './focusHandle';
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
  /** Mantine's fz: font size in design pixels, scaled like rem(). */
  fz?: number;
  /** Mantine's lh: a unitless line-height multiplier. */
  lh?: number;
  c?: TextColor;
  fw?: number;
  ta?: 'left' | 'center' | 'right';
  /** Single line with an ellipsis. */
  truncate?: boolean;
  /** Renders a block (`div`) on the web instead of a paragraph. */
  block?: boolean;
  /**
   * Inline text inside another Text: a `span` on the web that keeps its parent's size
   * and line height unless `size` or `fz` is given.
   */
  span?: boolean;
  id?: string;
  'aria-label'?: string;
  'aria-hidden'?: boolean;
  'aria-live'?: 'polite' | 'assertive' | 'off';
  role?: 'note' | 'status' | 'alert';
  /** Web tooltip; native ignores it. */
  title?: string;
  testID?: string;
  /** Web-only CSS hook (`data-ui`); see webHookProps. */
  webHook?: string;
  /** Focus this text from code (a status line a flow moves focus to). */
  ref?: Ref<FocusHandle>;
  /** Focusable from code but not in the tab order (`tabIndex=-1`). */
  focusable?: boolean;
  /** Web: the element a dialog focuses when it opens (`data-autofocus`). */
  dialogAutoFocus?: boolean;
  style?: StyleProp<TextStyle>;
}

/** Mantine's Text: a paragraph at a theme size that inherits color unless `c` is set. */
export function Text({
  children,
  size,
  fz,
  lh,
  c,
  fw,
  ta,
  truncate,
  block,
  span,
  id,
  role,
  title,
  testID,
  webHook,
  style,
  ref,
  focusable = false,
  dialogAutoFocus = false,
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
  'aria-live': ariaLive,
  ...margins
}: TextProps) {
  const theme = useTheme();
  const node = useRef<ComponentRef<typeof NativeText>>(null);
  useFocusHandle(ref, node);
  useDomAttributes(node, { tabindex: focusable ? '-1' : undefined, 'data-autofocus': dialogAutoFocus ? 'true' : undefined });
  const sized = !span || size !== undefined || fz !== undefined;
  const sizeKey = size ?? 'md';
  const fontSize = fz !== undefined ? theme.rem(fz) : theme.length(`--mantine-font-size-${sizeKey}`);
  return (
    <NativeText
      ref={node}
      id={id}
      testID={testID}
      {...webHookProps(webHook)}
      role={role}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden}
      aria-live={ariaLive}
      numberOfLines={truncate ? 1 : undefined}
      {...webProps({ role: role ?? (block || span ? undefined : 'paragraph'), title })}
      style={[
        span ? spanBase : textBase,
        {
          fontSize: sized ? fontSize : undefined,
          lineHeight: lh !== undefined ? theme.multiple(lh, fontSize) : sized ? theme.lineHeight(`--mantine-line-height-${sizeKey}`, fontSize) : undefined,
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

/** An inline run inside a paragraph: it keeps the paragraph's font. */
const spanBase = webStyle({ display: 'inline', fontFamily: 'inherit' });
