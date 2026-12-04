import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Pressable, Text as NativeText, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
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
  const pad = TRACK_PAD[size];
  const fontSize = theme.length(`--mantine-font-size-${size}`);
  const trackColor = checked ? theme.color('--mantine-primary-color-filled') : theme.color('--ui-switch-track');
  const dotColor = disabled ? theme.color('--mantine-color-disabled') : trackColor;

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
      style={[rowBase, webStyle({ cursor: disabled ? 'not-allowed' : 'pointer', WebkitTapHighlightColor: 'transparent' }), style]}
    >
      <View
        style={[
          trackBase,
          {
            width: theme.rem(track.width),
            height: theme.rem(track.height),
            borderRadius: theme.rem(1000),
            backgroundColor: disabled ? theme.color('--mantine-color-disabled') : trackColor,
          },
          webStyle({ transition: 'background-color 150ms ease' }),
        ]}
      >
        <View
          style={[
            thumbBase,
            {
              width: theme.rem(track.thumb),
              height: theme.rem(track.thumb),
              borderRadius: theme.rem(1000),
              top: theme.rem((track.height - track.thumb) / 2),
              left: checked ? theme.rem(track.width - track.thumb - pad) : theme.rem(pad),
              backgroundColor: theme.color('--mantine-color-white'),
            },
            // Mantine's thumb indicator, a dot in the track color 40% of the thumb wide.
            // The web paints it as a gradient so the thumb stays one box, like Mantine's ::before.
            webStyle({
              transition: 'left 150ms ease',
              backgroundImage: `radial-gradient(circle closest-side, ${dotColor} 40%, transparent calc(40% + 0.5px))`,
            }),
          ]}
        >
          <View style={[dotBase, { borderRadius: theme.rem(1000), backgroundColor: dotColor }, webStyle({ display: 'none' })]} />
        </View>
      </View>
      {label !== undefined ? (
        <NativeText
          {...webHookProps('switch-label')}
          style={[
            labelBase,
            {
              paddingLeft: theme.length('--mantine-spacing-sm'),
              fontSize,
              lineHeight: theme.rem(track.height),
              color: disabled ? theme.color('--mantine-color-disabled-color') : theme.color('--mantine-color-text'),
            },
          ]}
        >
          {label}
        </NativeText>
      ) : null}
    </Pressable>
  );
}

// Mantine's --switch-track-label-padding: the thumb's inset from the track's ends.
const TRACK_PAD: Record<SizeKey, number> = { xs: 2, sm: 2.5, md: 3, lg: 3, xl: 3.5 };

const rowBase: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', alignSelf: 'flex-start' };
const trackBase: ViewStyle = { position: 'relative', flexShrink: 0, overflow: 'hidden' };
const thumbBase: ViewStyle = { position: 'absolute', alignItems: 'center', justifyContent: 'center' };
const dotBase: ViewStyle = { width: '40%', height: '40%' };
const labelBase = [{ flexShrink: 1 } as TextStyle, webStyle({ fontFamily: 'inherit' })];
