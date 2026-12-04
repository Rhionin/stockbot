import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme, webHookProps, webProps } from '../theme';
import { htmlFlow } from './flow';
import { marginStyle, spacing, type MarginProps, type Spacing } from './spacing';

export interface StackProps extends MarginProps {
  children?: ReactNode;
  gap?: Spacing;
  align?: ViewStyle['alignItems'];
  justify?: ViewStyle['justifyContent'];
  id?: string;
  testID?: string;
  /** Web-only CSS hook (`data-ui`); see webHookProps. */
  webHook?: string;
  role?: 'group' | 'list' | 'region' | 'status' | 'note' | 'alert';
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-live'?: 'polite' | 'assertive' | 'off';
  /** Mantine's maw: maximum width in design pixels, scaled like rem(). */
  maw?: number;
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
  webHook,
  role,
  style,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-live': ariaLive,
  maw,
  ...margins
}: StackProps) {
  const theme = useTheme();
  return (
    <View
      id={id}
      testID={testID}
      {...webHookProps(webHook)}
      role={role}
      aria-label={ariaLabel}
      aria-live={ariaLive}
      {...webProps({ 'aria-labelledby': ariaLabelledBy })}
      style={[
        htmlFlow,
        { flexDirection: 'column', alignItems: align, justifyContent: justify, gap: spacing(theme, gap) },
        maw === undefined ? null : { maxWidth: theme.rem(maw) },
        marginStyle(theme, margins),
        style,
      ]}
    >
      {children}
    </View>
  );
}
