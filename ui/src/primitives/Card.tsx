import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme, webHookProps, webProps, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { spacing, type Spacing } from './spacing';

export interface CardProps {
  children?: ReactNode;
  padding?: Spacing;
  radius?: SizeKey;
  withBorder?: boolean;
  /** `paper`: Mantine's Paper, on the body color; a Card sits a shade lighter in dark mode. */
  surface?: 'card' | 'paper';
  role?: 'article' | 'region' | 'group' | 'listitem';
  id?: string;
  testID?: string;
  /** Web-only CSS hook (`data-ui`); see webHookProps. */
  webHook?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-busy'?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Mantine's Card and Paper (a Paper with padding): the app's surface color, optional hairline border. */
export function Card({
  children,
  padding = 'md',
  radius,
  withBorder = false,
  surface = 'card',
  role,
  id,
  testID,
  webHook,
  style,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-busy': ariaBusy,
}: CardProps) {
  const theme = useTheme();
  return (
    <View
      id={id}
      testID={testID}
      {...webHookProps(webHook)}
      role={role}
      aria-label={ariaLabel}
      aria-busy={ariaBusy}
      {...webProps({ 'aria-labelledby': ariaLabelledBy })}
      style={[
        {
          position: 'relative',
          overflow: 'hidden',
          flexDirection: 'column',
          padding: spacing(theme, padding),
          borderRadius: radius ? theme.length(`--mantine-radius-${radius}`) : theme.length('--mantine-radius-default'),
          backgroundColor: theme.color(surface === 'paper' ? '--mantine-color-body' : '--ui-card-bg'),
        },
        withBorder
          ? { borderWidth: theme.rem(1), borderStyle: 'solid', borderColor: theme.color('--ui-paper-border') }
          : null,
        webStyle({ color: 'var(--mantine-color-text)', zIndex: 'auto', minWidth: 'auto', flexShrink: 1, WebkitTapHighlightColor: 'transparent' }),
        style,
      ]}
    >
      {children}
    </View>
  );
}
