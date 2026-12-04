import { useRef, type ComponentRef } from 'react';
import { Pressable, Text as NativeText, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { focusRingProps, useDomEvent, useTheme, webHookProps, webProps, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { normalizeOptions, type SelectOption } from './selectTypes';

export interface SegmentedControlProps {
  data: ReadonlyArray<SelectOption | string>;
  value: string;
  onChange: (value: string) => void;
  /** Stretches the track to its container, segments sharing the width. */
  fullWidth?: boolean;
  size?: SizeKey;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  testID?: string;
  /** Web-only CSS and test hook on the track (`data-ui`); each segment carries `segmented-control`. */
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

// Mantine's segment label padding per size, in design pixels (vertical, horizontal).
const PADDING: Record<SizeKey, [number, number]> = { xs: [3, 6], sm: [5, 10], md: [7, 14], lg: [9, 16], xl: [12, 20] };

/**
 * A row of mutually exclusive choices on a track, the chosen one raised. It is a
 * radio group: arrow keys move the choice, and each segment is a `radio`.
 */
export function SegmentedControl({
  data,
  value,
  onChange,
  fullWidth = false,
  size = 'sm',
  disabled = false,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  testID,
  webHook,
  style,
}: SegmentedControlProps) {
  const theme = useTheme();
  const host = useRef<ComponentRef<typeof View>>(null);
  const options = normalizeOptions(data);
  const current = options.some((option) => option.value === value) ? value : options[0]?.value;
  const [padY, padX] = PADDING[size];
  const fontSize = theme.length(`--mantine-font-size-${size}`);

  useDomEvent(host, 'keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    const step = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 0;
    if (step === 0 || disabled) return;
    const enabled = options.filter((option) => !option.disabled);
    const index = enabled.findIndex((option) => option.value === current);
    if (index < 0) return;
    event.preventDefault();
    const next = enabled[(index + step + enabled.length) % enabled.length];
    const track = host.current as unknown as HTMLElement | null;
    track?.querySelector<HTMLElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus();
    onChange(next.value);
  });

  return (
    <View
      ref={host}
      role="radiogroup"
      testID={testID}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      {...webHookProps(webHook)}
      style={[
        trackBase,
        {
          padding: theme.rem(4),
          borderRadius: theme.length('--mantine-radius-default'),
          backgroundColor: theme.color('--ui-segmented-bg'),
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
        },
        style,
      ]}
    >
      {options.map((option) => {
        const active = option.value === current;
        const optionDisabled = disabled || option.disabled === true;
        return (
          <Pressable
            key={option.value}
            role="radio"
            aria-checked={active}
            aria-disabled={optionDisabled || undefined}
            disabled={optionDisabled}
            onPress={() => {
              if (!active) onChange(option.value);
            }}
            {...webProps({ tabIndex: active && !optionDisabled ? 0 : -1, 'data-value': option.value })}
            {...focusRingProps({ ui: 'segmented-control' })}
            style={[
              segmentBase,
              {
                flexGrow: fullWidth ? 1 : 0,
                flexBasis: fullWidth ? 0 : 'auto',
                paddingVertical: theme.rem(padY),
                paddingHorizontal: theme.rem(padX),
                borderRadius: theme.length('--mantine-radius-default'),
                backgroundColor: active ? theme.color('--ui-segmented-active') : 'transparent',
                opacity: optionDisabled ? 0.5 : 1,
              },
              active ? webStyle({ boxShadow: 'var(--mantine-shadow-xs)' }) : null,
              webStyle({ cursor: optionDisabled ? 'not-allowed' : active ? 'default' : 'pointer', transition: 'background-color 150ms ease' }),
            ]}
          >
            <NativeText
              numberOfLines={1}
              style={[
                labelBase,
                {
                  fontSize,
                  lineHeight: theme.multiple(1.55, fontSize),
                  fontWeight: String(theme.number('--mantine-font-weight-medium')) as TextStyle['fontWeight'],
                  color: active ? theme.color('--mantine-color-text') : theme.color('--ui-segmented-label'),
                },
              ]}
            >
              {option.label}
            </NativeText>
          </Pressable>
        );
      })}
    </View>
  );
}

const trackBase: ViewStyle = { flexDirection: 'row', alignItems: 'stretch' };
const segmentBase: ViewStyle = { alignItems: 'center', justifyContent: 'center', minWidth: 0 };
const labelBase: TextStyle = { textAlign: 'center' };
