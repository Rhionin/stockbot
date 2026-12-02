import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../theme';
import { htmlFlow } from './flow';
import { marginStyle, spacing, type MarginProps, type Spacing } from './spacing';

export interface StackProps extends MarginProps {
  children?: ReactNode;
  gap?: Spacing;
  align?: ViewStyle['alignItems'];
  justify?: ViewStyle['justifyContent'];
  id?: string;
  testID?: string;
  role?: 'group' | 'list' | 'region' | 'status' | 'note';
  'aria-label'?: string;
  'aria-live'?: 'polite' | 'assertive' | 'off';
  style?: StyleProp<ViewStyle>;
}

/** Mantine's Stack: a column with a theme gap. */
export function Stack({
  children,
  gap = 'md',
  align = 'stretch',
  justify = 'flex-start',
  id,
  testID,
  role,
  style,
  'aria-label': ariaLabel,
  'aria-live': ariaLive,
  ...margins
}: StackProps) {
  const theme = useTheme();
  return (
    <View
      id={id}
      testID={testID}
      role={role}
      aria-label={ariaLabel}
      aria-live={ariaLive}
      style={[
        htmlFlow,
        { flexDirection: 'column', alignItems: align, justifyContent: justify, gap: spacing(theme, gap) },
        marginStyle(theme, margins),
        style,
      ]}
    >
      {children}
    </View>
  );
}
