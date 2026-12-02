import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../theme';
import { htmlFlow } from './flow';
import { marginStyle, spacing, type MarginProps, type Spacing } from './spacing';

export interface GroupProps extends MarginProps {
  children?: ReactNode;
  gap?: Spacing;
  align?: ViewStyle['alignItems'];
  justify?: ViewStyle['justifyContent'];
  wrap?: 'wrap' | 'nowrap';
  id?: string;
  testID?: string;
  role?: 'group' | 'toolbar';
  'aria-label'?: string;
  style?: StyleProp<ViewStyle>;
}

/** Mantine's Group: a wrapping row with a theme gap, centered on the cross axis. */
export function Group({
  children,
  gap = 'md',
  align = 'center',
  justify = 'flex-start',
  wrap = 'wrap',
  id,
  testID,
  role,
  style,
  'aria-label': ariaLabel,
  ...margins
}: GroupProps) {
  const theme = useTheme();
  return (
    <View
      id={id}
      testID={testID}
      role={role}
      aria-label={ariaLabel}
      style={[
        htmlFlow,
        { flexDirection: 'row', flexWrap: wrap, alignItems: align, justifyContent: justify, gap: spacing(theme, gap) },
        marginStyle(theme, margins),
        style,
      ]}
    >
      {children}
    </View>
  );
}
