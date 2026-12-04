import { useState, type ReactNode } from 'react';
import { Linking, Platform, Text as NativeText, type StyleProp, type TextStyle } from 'react-native';
import { useTheme, webHookProps, webProps, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { useAppNavigate } from './navigation';

export interface AnchorProps {
  children?: ReactNode;
  /** An outside URL (or a full-page load). */
  href?: string;
  /** An in-app path, moved to through the app's NavigationProvider without a reload. */
  to?: string;
  /** Web: open in a new tab (`target="_blank"` with `rel="noopener noreferrer"`). */
  external?: boolean;
  size?: SizeKey;
  fw?: number;
  id?: string;
  testID?: string;
  'aria-label'?: string;
  webHook?: string;
  style?: StyleProp<TextStyle>;
}

/**
 * Mantine's Anchor: link-colored text that underlines on hover. On the web it is a
 * real `<a href>`. With `to`, a plain click moves through the app's router; a modified
 * click (new tab, new window) is left to the browser. A surface can recolor it by
 * setting `--ui-anchor-color`.
 */
export function Anchor({ children, href, to, external, size = 'md', fw, id, testID, 'aria-label': ariaLabel, webHook, style }: AnchorProps) {
  const theme = useTheme();
  const navigate = useAppNavigate();
  const fontSize = theme.length(`--mantine-font-size-${size}`);
  const [hovered, setHovered] = useState(false);
  const target = to ?? href ?? '';
  const web = Platform.OS === 'web';
  const onNativePress = () => {
    if (to !== undefined && navigate) navigate(to);
    else void Linking.openURL(target);
  };
  const onWebClick = (event: MouseEvent) => {
    if (to === undefined || !navigate) return;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };
  return (
    <NativeText
      id={id}
      testID={testID}
      role="link"
      aria-label={ariaLabel}
      // On the web the <a href> navigates by itself; Linking.openURL would also open a new tab.
      onPress={web ? undefined : onNativePress}
      {...webProps({
        href: target,
        hrefAttrs: external ? { target: '_blank', rel: 'noopener noreferrer' } : undefined,
        onClick: onWebClick,
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
      })}
      {...webHookProps(webHook)}
      style={[
        anchorBase,
        {
          color: theme.override('--ui-anchor-color', theme.color('--mantine-color-anchor')),
          textDecorationLine: hovered ? 'underline' : 'none',
          // An anchor is Mantine Text: it sets its own size, line height, and weight
          // instead of inheriting the paragraph's.
          fontSize,
          lineHeight: theme.lineHeight(`--mantine-line-height-${size}`, fontSize),
          fontWeight: String(fw ?? theme.number('--mantine-font-weight-regular')) as TextStyle['fontWeight'],
        },
        style,
      ]}
    >
      {children}
    </NativeText>
  );
}

const anchorBase = webStyle({ display: 'inline', fontFamily: 'inherit', cursor: 'pointer', WebkitTapHighlightColor: 'transparent' });
