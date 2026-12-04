import type { ReactNode } from 'react';
import { Text as NativeText, View, type TextStyle, type ViewStyle } from 'react-native';
import { useTheme, webHookProps, webStyle } from '../theme';
import type { ThemeColor } from '../theme/themeVars';
import { variantColors } from './variantColors';

export interface IndicatorProps {
  children?: ReactNode;
  /** The count or word in the dot; without one it is a plain dot. */
  label?: ReactNode;
  /** Hides the dot. */
  disabled?: boolean;
  /** The dot's height in design pixels. */
  size?: number;
  color?: ThemeColor;
  /** How far in from the top-right corner the dot's center sits, in design pixels. */
  offset?: number;
  /** Web-only CSS and test hook on the dot (`data-ui`). */
  webHook?: string;
}

/** Mantine's Indicator: a filled dot, with an optional count, on the top-right corner of its child. Decorative. */
export function Indicator({ children, label, disabled = false, size = 10, color = 'red', offset = 0, webHook }: IndicatorProps) {
  const theme = useTheme();
  const colors = variantColors(theme, 'filled', color);
  return (
    <View style={wrap}>
      {children}
      {disabled ? null : (
        <View
          aria-hidden
          {...webHookProps(webHook)}
          style={[
            dot,
            {
              top: theme.rem(offset - size / 2),
              right: theme.rem(offset - size / 2),
              minWidth: theme.rem(size),
              height: theme.rem(size),
              paddingHorizontal: label === undefined ? 0 : theme.rem(size / 4),
              backgroundColor: colors.background,
            },
          ]}
        >
          {label === undefined ? null : (
            <NativeText style={[text, { color: colors.color, fontSize: theme.length('--mantine-font-size-xs'), lineHeight: theme.rem(size) }]}>
              {label}
            </NativeText>
          )}
        </View>
      )}
    </View>
  );
}

const wrap: ViewStyle = { position: 'relative', alignSelf: 'flex-start' };
const dot = [{ position: 'absolute', zIndex: 200, borderRadius: 1000, alignItems: 'center', justifyContent: 'center' } as ViewStyle, webStyle({ pointerEvents: 'none' })];
const text = [{ fontWeight: '400' } as TextStyle, webStyle({ fontFamily: 'inherit', whiteSpace: 'nowrap' })];
