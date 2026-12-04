import { View } from 'react-native';
import { useTheme, webHookProps, webStyle } from '../theme';
import { loaderColor, loaderPixels, type LoaderProps } from './loaderSize';

export type { LoaderProps } from './loaderSize';

/** Mantine's oval Loader: a ring with one clear quarter, spun by CSS. */
export function Loader({ size = 'md', color, colorVar, ink: inkProp, testID, webHook, 'aria-label': ariaLabel }: LoaderProps) {
  const theme = useTheme();
  const px = loaderPixels(theme, size);
  const ink = loaderColor(theme, { color, colorVar, ink: inkProp });
  return (
    <View
      testID={testID}
      {...webHookProps(webHook)}
      aria-label={ariaLabel}
      role={ariaLabel ? 'progressbar' : undefined}
      aria-hidden={ariaLabel ? undefined : true}
      style={[
        {
          width: px,
          height: px,
          borderRadius: theme.rem(10000),
          borderStyle: 'solid',
          borderTopColor: ink,
          borderRightColor: ink,
          borderBottomColor: ink,
          borderLeftColor: 'transparent',
        },
        webStyle({
          display: 'inline-block',
          borderWidth: `calc(${px as unknown as string} / 8)`,
          animation: 'ui-loader-spin 1.2s linear infinite',
        }),
      ]}
    />
  );
}
