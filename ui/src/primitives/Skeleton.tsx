import { View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme, webHookProps, webStyle } from '../theme';
import { marginStyle, type MarginProps } from './spacing';

export interface SkeletonProps extends MarginProps {
  /** Height in design pixels. */
  height?: number;
  /** Width in design pixels, or a percentage of the container. */
  width?: number | `${number}%`;
  circle?: boolean;
  testID?: string;
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

/** A pulsing placeholder block shown while content loads; hidden from assistive tech. */
export function Skeleton({ height = 16, width = '100%', circle = false, testID, webHook, style, ...margins }: SkeletonProps) {
  const theme = useTheme();
  const resolvedWidth: DimensionValue = typeof width === 'number' ? theme.rem(width) : width;
  return (
    <View
      testID={testID}
      aria-hidden
      {...webHookProps(['skeleton', webHook].filter(Boolean).join(' '))}
      style={[
        {
          height: theme.rem(height),
          width: circle ? theme.rem(height) : resolvedWidth,
          borderRadius: circle ? theme.rem(1000) : theme.length('--mantine-radius-default'),
          backgroundColor: theme.color('--ui-skeleton'),
        },
        webStyle({ animation: 'ui-skeleton-fade 1500ms linear infinite' }),
        marginStyle(theme, margins),
        style,
      ]}
    />
  );
}
