import { useState, type ReactNode } from 'react';
import { Linking, Platform, Text as NativeText, type StyleProp, type TextStyle } from 'react-native';
import { useTheme, webHookProps, webProps, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';

export interface AnchorProps {
  children?: ReactNode;
  href: string;
  size?: SizeKey;
  fw?: number;
  id?: string;
  testID?: string;
  webHook?: string;
  style?: StyleProp<TextStyle>;
}

/**
 * Mantine's Anchor: link-colored text that underlines on hover. On the web it
 * is a real `<a href>`; on native it opens the URL.
 */
export function Anchor({ children, href, size = 'md', fw, id, testID, webHook, style }: AnchorProps) {
  const theme = useTheme();
  const fontSize = theme.length(`--mantine-font-size-${size}`);
  const [hovered, setHovered] = useState(false);
  return (
    <NativeText
      id={id}
      testID={testID}
      role="link"
      // On the web the <a href> navigates by itself; Linking.openURL would also open a new tab.
      onPress={Platform.OS === 'web' ? undefined : () => { void Linking.openURL(href); }}
      {...webProps({
        href,
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
      })}
      {...webHookProps(webHook)}
      style={[
        anchorBase,
        {
          color: theme.color('--mantine-color-anchor'),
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
