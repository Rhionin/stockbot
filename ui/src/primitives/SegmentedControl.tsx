import { useRef, type ComponentRef } from 'react';
import { Pressable, Text as NativeText, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { focusRingProps, useDomEvent, useTheme, webHookProps, webOr, webProps, webStyle } from '../theme';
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
  /** Raises each segment to a literal 44px touch target. */
  touch?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  testID?: string;
  /** Web-only CSS and test hook on the track (`data-ui`); each segment carries `segmented-control`. */
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

// Mantine's segment label padding per size, in design pixels (vertical, horizontal).
const PADDING: Record<SizeKey, [number, number]> = { xs: [2, 6], sm: [3, 10], md: [4, 14], lg: [7, 16], xl: [10, 20] };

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
  touch = false,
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
    if (next === undefined) return;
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
          overflow: 'hidden',
        },
        webStyle({ display: fullWidth ? 'flex' : 'inline-flex' }),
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
            {...webProps({ tabIndex: active && !optionDisabled ? 0 : -1 })}
            {...focusRingProps({ ui: 'segmented-control', value: option.value })}
            style={[
              segmentBase,
              {
                // Mantine gives every segment flex: 1, so they share the track evenly.
                flexGrow: 1,
                flexBasis: 0,
                minHeight: touch ? theme.px(44) : undefined,
                paddingVertical: theme.rem(padY),
                paddingHorizontal: theme.rem(padX),
                // Mantine's indicator radius: max(radius - 4px, radius / 4).
                borderRadius: webOr('max(calc(var(--mantine-radius-default) - 4px), calc(var(--mantine-radius-default) / 4))', 2) as unknown as number,
                backgroundColor: active ? theme.color('--ui-segmented-active') : 'transparent',
                opacity: optionDisabled ? 0.5 : 1,
              },
              active ? webStyle({ boxShadow: 'var(--ui-segmented-shadow)' }) : null,
              webStyle({ cursor: optionDisabled ? 'not-allowed' : active ? 'default' : 'pointer', transition: 'background-color 150ms ease' }),
            ]}
          >
            <NativeText
              numberOfLines={1}
              style={[
                labelBase,
                {
                  fontSize,
                  lineHeight: theme.lineHeight('--mantine-line-height', fontSize),
                  fontWeight: String(theme.number('--mantine-font-weight-medium')) as TextStyle['fontWeight'],
                  color: active ? theme.color('--ui-segmented-active-label') : theme.color('--ui-segmented-label'),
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
// A segment never shrinks below its label (Mantine's min-width: auto with nowrap labels).
const segmentBase = [{ alignItems: 'center', justifyContent: 'center' } as ViewStyle, webStyle({ minWidth: 'auto' })];
const labelBase = [{ textAlign: 'center' } as TextStyle, webStyle({ fontFamily: 'inherit', userSelect: 'none' })];
