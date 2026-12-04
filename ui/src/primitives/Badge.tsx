import type { ReactNode } from 'react';
import { Text as NativeText, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useTheme, webHookProps, webStyle } from '../theme';
import type { SizeKey, ThemeColor } from '../theme/themeVars';
import { marginStyle, type MarginProps } from './spacing';
import { variantColors, type Variant } from './variantColors';

// Mantine's --badge-height-*, --badge-fz-*, --badge-padding-x-* in design pixels.
const HEIGHT: Record<SizeKey, number> = { xs: 16, sm: 18, md: 20, lg: 26, xl: 32 };
const FONT: Record<SizeKey, number> = { xs: 9, sm: 10, md: 11, lg: 13, xl: 16 };
const PADDING_X: Record<SizeKey, number> = { xs: 6, sm: 8, md: 10, lg: 12, xl: 16 };

export interface BadgeProps extends MarginProps {
  children?: ReactNode;
  size?: SizeKey;
  variant?: Exclude<Variant, 'subtle'>;
  color?: ThemeColor;
  id?: string;
  testID?: string;
  /** Web-only CSS hook (`data-ui`); see webHookProps. */
  webHook?: string;
  'aria-label'?: string;
  /** A decorative count beside a label that already names it. */
  'aria-hidden'?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Mantine's Badge: an uppercase pill sized to its label. */
export function Badge({
  children,
  size = 'md',
  variant = 'filled',
  color,
  id,
  testID,
  webHook,
  style,
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
  ...margins
}: BadgeProps) {
  const theme = useTheme();
  const colors = variantColors(theme, variant, color);
  const height = theme.rem(HEIGHT[size]);
  return (
    <View
      id={id}
      testID={testID}
      {...webHookProps(webHook)}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden}
      style={[
        badgeBase,
        {
          height,
          paddingHorizontal: theme.rem(PADDING_X[size]),
          borderRadius: theme.rem(1000),
          borderWidth: theme.rem(1),
          borderStyle: 'solid',
          borderColor: colors.border,
          backgroundColor: colors.background,
        },
        marginStyle(theme, margins),
        style,
      ]}
    >
      <NativeText
        numberOfLines={1}
        style={[
          labelBase,
          {
            color: colors.color,
            fontSize: theme.rem(FONT[size]),
            fontWeight: String(theme.number('--mantine-font-weight-bold')) as TextStyle['fontWeight'],
            letterSpacing: theme.rem(0.25),
            lineHeight: theme.rem(HEIGHT[size] - 2),
          },
        ]}
      >
        {children}
      </NativeText>
    </View>
  );
}

const badgeBase = [
  { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start', overflow: 'hidden' } as ViewStyle,
  webStyle({ display: 'inline-grid', width: 'fit-content', alignSelf: 'auto', cursor: 'default', WebkitTapHighlightColor: 'transparent' }),
];
const labelBase = [
  { textTransform: 'uppercase' } as TextStyle,
  webStyle({ display: 'block', fontFamily: 'inherit', whiteSpace: 'nowrap', cursor: 'inherit' }),
];
