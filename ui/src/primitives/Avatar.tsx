import { useState } from 'react';
import { Image, Text as NativeText, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useTheme, webHookProps, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { variantColors } from './variantColors';

export interface AvatarProps {
  /** The picture; without one, or if it fails to load, the initials of `name` show. */
  src?: string | null;
  name?: string;
  /** Pixels, as Mantine's numeric size. */
  size?: number;
  radius?: SizeKey | 'xl';
  /** Web-only CSS hook (`data-ui`). */
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
}

/** Mantine's Avatar: a picture, or the light gray initials when there is none. Decorative. */
export function Avatar({ src, name = '', size = 38, radius = 'xl', webHook, style }: AvatarProps) {
  const theme = useTheme();
  const [failed, setFailed] = useState<string | null>(null);
  const colors = variantColors(theme, 'light', 'gray');
  const showImage = typeof src === 'string' && src !== '' && failed !== src;
  const length = theme.rem(size);
  return (
    <View
      aria-hidden
      {...webHookProps(webHook)}
      style={[
        avatarBase,
        {
          width: length,
          height: length,
          borderRadius: radius === 'xl' ? 1000 : theme.length(`--mantine-radius-${radius}`),
          backgroundColor: showImage ? 'transparent' : colors.background,
        },
        style,
      ]}
    >
      {showImage ? (
        <Image source={{ uri: src }} alt="" onError={() => setFailed(src)} style={imageFill} />
      ) : (
        <NativeText
          style={[
            initialsText,
            {
              color: colors.color,
              fontSize: theme.rem(size / 2.5),
              fontWeight: String(theme.number('--mantine-font-weight-bold')) as TextStyle['fontWeight'],
            },
          ]}
        >
          {initials(name)}
        </NativeText>
      )}
    </View>
  );
}

const avatarBase: ViewStyle = { overflow: 'hidden', alignItems: 'center', justifyContent: 'center', flexShrink: 0 };
const imageFill = { width: '100%', height: '100%', resizeMode: 'cover' } as const;
const initialsText = [{ textAlign: 'center' } as TextStyle, webStyle({ fontFamily: 'inherit', userSelect: 'none', lineHeight: '1' })];
