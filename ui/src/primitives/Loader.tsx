import { useEffect, useMemo } from 'react';
import { Animated, Easing } from 'react-native';
import { useTheme, webHookProps } from '../theme';
import { loaderColor, loaderPixels, type LoaderProps } from './loaderSize';

export type { LoaderProps } from './loaderSize';

/** Mantine's oval Loader on native: the same ring, spun with Animated. */
export function Loader({ size = 'md', color, colorVar, ink: inkProp, testID, webHook, 'aria-label': ariaLabel }: LoaderProps) {
  const theme = useTheme();
  const px = loaderPixels(theme, size);
  const ink = loaderColor(theme, { color, colorVar, ink: inkProp });
  const turn = useMemo(() => new Animated.Value(0), []);
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(turn, { toValue: 1, duration: 1200, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [turn]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <Animated.View
      testID={testID}
      {...webHookProps(webHook)}
      aria-label={ariaLabel}
      role={ariaLabel ? 'progressbar' : undefined}
      aria-hidden={ariaLabel ? undefined : true}
      style={{
        width: px,
        height: px,
        borderRadius: px / 2,
        borderWidth: px / 8,
        borderTopColor: ink,
        borderRightColor: ink,
        borderBottomColor: ink,
        borderLeftColor: 'transparent',
        transform: [{ rotate }],
      }}
    />
  );
}
