import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Pressable, Text as NativeText, View, type StyleProp, type ViewStyle } from 'react-native';
import { focusRingProps, useTheme, webHookProps, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';

// Mantine's --switch-height / --switch-width / --switch-thumb-size per size, in design pixels.
const TRACK: Record<SizeKey, { width: number; height: number; thumb: number }> = {
  xs: { width: 32, height: 16, thumb: 12 },
  sm: { width: 38, height: 20, thumb: 14 },
  md: { width: 46, height: 24, thumb: 18 },
  lg: { width: 56, height: 30, thumb: 22 },
  xl: { width: 72, height: 36, thumb: 28 },
};

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  'aria-label'?: string;
  size?: SizeKey;
  disabled?: boolean;
  testID?: string;
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

/** An on/off toggle with its label beside it; a `switch` the whole row presses. */
export function Switch({
  checked,
  onChange,
  label,
  'aria-label': ariaLabel,
  size = 'sm',
  disabled = false,
  testID,
  webHook,
  style,
}: SwitchProps) {
  const theme = useTheme();
  // react-native-web hands a Pressable its press config in a passive effect; read the latest props.
  const latest = useRef({ checked, onChange, disabled });
  useLayoutEffect(() => {
    latest.current = { checked, onChange, disabled };
  });
  const toggle = useCallback(() => {
    if (!latest.current.disabled) latest.current.onChange(!latest.current.checked);
  }, []);
  const track = TRACK[size];
  const inset = (track.height - track.thumb) / 2 - 1;
  const fontSize = theme.length(`--mantine-font-size-${size}`);

  return (
    <Pressable
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
      aria-disabled={disabled || undefined}
      testID={testID}
      onPress={toggle}
      disabled={disabled}
      {...focusRingProps({ ui: ['switch', webHook].filter(Boolean).join(' ') })}
      style={[rowBase, { opacity: disabled ? 0.6 : 1 }, webStyle({ cursor: disabled ? 'not-allowed' : 'pointer' }), style]}
    >
      <View
        style={[
          trackBase,
          {
            width: theme.rem(track.width),
            height: theme.rem(track.height),
            borderRadius: theme.rem(1000),
            borderWidth: theme.rem(1),
            borderColor: checked ? theme.color('--mantine-primary-color-filled') : theme.color('--ui-input-bd'),
            backgroundColor: checked ? theme.color('--mantine-primary-color-filled') : theme.color('--ui-switch-track'),
          },
          webStyle({ transition: 'background-color 150ms ease, border-color 150ms ease' }),
        ]}
      >
        <View
          style={[
            thumbBase,
            {
              width: theme.rem(track.thumb),
              height: theme.rem(track.thumb),
              borderRadius: theme.rem(1000),
              top: theme.rem(inset),
              left: checked ? theme.rem(track.width - track.thumb - inset - 2) : theme.rem(inset),
              backgroundColor: theme.color('--mantine-color-white'),
              borderWidth: theme.rem(1),
              borderColor: checked ? theme.color('--mantine-color-white') : theme.color('--ui-input-bd'),
            },
            webStyle({ transition: 'left 150ms ease' }),
          ]}
        />
      </View>
      {label !== undefined ? (
        <NativeText
          {...webHookProps('switch-label')}
          style={{
            paddingLeft: theme.lengthTimes('--mantine-spacing-sm', 1),
            fontSize,
            lineHeight: theme.lineHeight('--mantine-line-height', fontSize),
            color: theme.color('--mantine-color-text'),
            flexShrink: 1,
          }}
        >
          {label}
        </NativeText>
      ) : null}
    </Pressable>
  );
}

const rowBase: ViewStyle = { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' };
const trackBase: ViewStyle = { position: 'relative', borderStyle: 'solid', flexShrink: 0 };
const thumbBase: ViewStyle = { position: 'absolute', borderStyle: 'solid' };
