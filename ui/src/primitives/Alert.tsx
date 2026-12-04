import { useId, type ReactNode } from 'react';
import { View, Text as NativeText, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { InheritedColorProvider, useTheme, webHookProps, webProps, webStyle } from '../theme';
import type { ThemeColor } from '../theme/themeVars';
import { marginStyle, spacing, type MarginProps, type Spacing } from './spacing';
import { variantColors, type Variant } from './variantColors';

export interface AlertProps extends MarginProps {
  children?: ReactNode;
  title?: ReactNode;
  /** Mantine's icon slot: 20px, left of the title and message. */
  icon?: ReactNode;
  color?: ThemeColor;
  variant?: Extract<Variant, 'light' | 'filled' | 'outline' | 'default' | 'transparent'>;
  /** Mantine's default is an assertive alert; pass `status` for polite updates. */
  role?: 'alert' | 'status' | 'note';
  id?: string;
  testID?: string;
  /** Web-only CSS hook (`data-ui`); see webHookProps. */
  webHook?: string;
  'aria-live'?: 'polite' | 'assertive' | 'off';
  /** Mantine's py/px style props: vertical and horizontal padding. */
  py?: Spacing;
  px?: Spacing;
  style?: StyleProp<ViewStyle>;
}

/** Mantine's Alert: a tinted box with an optional bold title over its message. */
export function Alert({
  children,
  title,
  icon,
  color,
  variant = 'light',
  role = 'alert',
  id,
  testID,
  webHook,
  style,
  'aria-live': ariaLive,
  py,
  px,
  ...margins
}: AlertProps) {
  const theme = useTheme();
  const generatedId = useId();
  const rootId = id ?? `ui-alert-${generatedId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const titleId = title ? `${rootId}-title` : undefined;
  const bodyId = `${rootId}-body`;
  const colors = variantColors(theme, variant, color);
  const messageColor = variant === 'filled' ? colors.color : theme.color('--ui-alert-message');
  return (
    <View
      id={rootId}
      testID={testID}
      {...webHookProps(webHook)}
      role={role}
      aria-live={ariaLive}
      {...webProps({
        'aria-describedby': children ? bodyId : undefined,
        'aria-labelledby': titleId,
      })}
      style={[
        {
          paddingVertical: spacing(theme, py) ?? theme.length('--mantine-spacing-md'),
          paddingHorizontal: spacing(theme, px) ?? theme.length('--mantine-spacing-md'),
          borderRadius: theme.length('--mantine-radius-default'),
          overflow: 'hidden',
          backgroundColor: colors.background,
          borderWidth: theme.rem(1),
          borderStyle: 'solid',
          borderColor: colors.border,
        },
        webStyle({ color: colors.color }),
        marginStyle(theme, margins),
        style,
      ]}
    >
      <View style={{ flexDirection: 'row' }}>
        {icon ? (
          <View style={[iconSlot, { width: theme.rem(20), height: theme.rem(20), marginRight: theme.length('--mantine-spacing-md'), marginTop: theme.rem(1) }]}>{icon}</View>
        ) : null}
        <View style={{ flex: 1, flexDirection: 'column', gap: theme.length('--mantine-spacing-xs') }}>
          {title ? (
            <View style={titleRow}>
              <NativeText
                id={titleId}
                style={[
                  titleLabel,
                  {
                    color: colors.color,
                    fontSize: theme.length('--mantine-font-size-sm'),
                    fontWeight: String(theme.number('--mantine-font-weight-bold')) as TextStyle['fontWeight'],
                  },
                ]}
              >
                {title}
              </NativeText>
            </View>
          ) : null}
          {children ? (
            <InheritedColorProvider value={variant === 'filled' ? null : '--ui-alert-message'}>
              <View
                id={bodyId}
                style={[
                  { overflow: 'hidden' },
                  webStyle({
                    display: 'block',
                    textOverflow: 'ellipsis',
                    fontSize: theme.length('--mantine-font-size-sm'),
                    color: messageColor,
                  }),
                ]}
              >
                {typeof children === 'string' ? (
                  <NativeText style={[inheritedText, { color: messageColor, fontSize: theme.length('--mantine-font-size-sm') }]}>{children}</NativeText>
                ) : children}
              </View>
            </InheritedColorProvider>
          ) : null}
        </View>
      </View>
    </View>
  );
}

// Bare message text takes the message box's font, as Mantine's does.
const inheritedText = webStyle({ display: 'block', font: 'inherit', whiteSpace: 'normal' });
const iconSlot: ViewStyle = { alignItems: 'center', justifyContent: 'center', flexShrink: 0 };
const titleRow: ViewStyle = { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' };
const titleLabel = [
  { overflow: 'hidden' } as TextStyle,
  webStyle({ display: 'block', fontFamily: 'inherit', textOverflow: 'ellipsis', lineHeight: 'inherit', whiteSpace: 'normal' }),
];
