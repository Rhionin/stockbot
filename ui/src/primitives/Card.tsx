import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { spacing, type Spacing } from './spacing';

export interface CardProps {
  children?: ReactNode;
  padding?: Spacing;
  radius?: SizeKey;
  withBorder?: boolean;
  role?: 'article' | 'region' | 'group';
  id?: string;
  testID?: string;
  'aria-label'?: string;
  'aria-busy'?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Mantine's Card (a Paper with padding): the app's surface color, optional hairline border. */
export function Card({
  children,
  padding = 'md',
  radius,
  withBorder = false,
  role,
  id,
  testID,
  style,
  'aria-label': ariaLabel,
  'aria-busy': ariaBusy,
}: CardProps) {
  const theme = useTheme();
  return (
    <View
      id={id}
      testID={testID}
      role={role}
      aria-label={ariaLabel}
      aria-busy={ariaBusy}
      style={[
        {
          position: 'relative',
          overflow: 'hidden',
          flexDirection: 'column',
          padding: spacing(theme, padding),
          borderRadius: radius ? theme.length(`--mantine-radius-${radius}`) : theme.length('--mantine-radius-default'),
          backgroundColor: theme.color('--ui-card-bg'),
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
