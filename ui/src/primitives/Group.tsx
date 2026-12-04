import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme, webHookProps } from '../theme';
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
  /** Web-only CSS hook (`data-ui`); see webHookProps. */
  webHook?: string;
  role?: 'group' | 'toolbar' | 'status';
  'aria-label'?: string;
  'aria-busy'?: boolean;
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
  webHook,
  role,
  style,
  'aria-label': ariaLabel,
  'aria-busy': ariaBusy,
  ...margins
}: GroupProps) {
  const theme = useTheme();
  return (
    <View
      id={id}
      testID={testID}
      {...webHookProps(webHook)}
      role={role}
      aria-label={ariaLabel}
      aria-busy={ariaBusy}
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
