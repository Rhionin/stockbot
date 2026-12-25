import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { useNarrow } from './useNarrow';
import { Pressable, Text as NativeText, View, type StyleProp, type ViewStyle } from 'react-native';
import { focusRingProps, useDomAttributes, useDomEvent, useTheme, webHookProps, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { RadioDot } from './RadioDot';
import { FieldLabel, FieldMessage } from './TextInput';

// Mantine's --radio-size-*, --radio-icon-size-*, and --label-lh-* in design pixels.
const CIRCLE: Record<SizeKey, number> = { xs: 16, sm: 20, md: 24, lg: 30, xl: 36 };
const DOT: Record<SizeKey, number> = { xs: 6, sm: 8, md: 10, lg: 14, xl: 16 };
const LABEL_LINE: Record<SizeKey, number> = { xs: 16, sm: 20, md: 24, lg: 30, xl: 36 };

interface RadioGroupState {
  value: string;
  onChange: (value: string) => void;
  tabbable: string | undefined;
  register: (value: string) => () => void;
}

const RadioGroupContext = createContext<RadioGroupState | null>(null);

export interface RadioGroupProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  /** A quieter line under the label; the group is described by it. */
  description?: string;
  children?: ReactNode;
  id?: string;
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Mantine's Radio.Group: a labelled set of radios where one is selected. It is
 * one tab stop, and the arrow keys move the selection, like native radios.
 */
export function RadioGroup({ value, onChange, label, description, children, id, webHook, style }: RadioGroupProps) {
  const theme = useTheme();
  const generated = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const labelId = `${id ?? `ui-radiogroup-${generated}`}-label`;
  const descriptionId = `${id ?? `ui-radiogroup-${generated}`}-description`;
  const host = useRef<ComponentRef<typeof View>>(null);
  const [values, setValues] = useState<string[]>([]);

  const register = useCallback((radioValue: string) => {
    setValues((current) => (current.includes(radioValue) ? current : [...current, radioValue]));
    return () => setValues((current) => current.filter((candidate) => candidate !== radioValue));
  }, []);

  useDomEvent(host, 'keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    const step = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 0;
    const group = host.current as unknown as HTMLElement | null;
    if (step === 0 || !group) return;
    const radios = [...group.querySelectorAll<HTMLElement>('[role="radio"]:not([aria-disabled="true"])')];
    const index = radios.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    event.preventDefault();
    const next = radios[(index + step + radios.length) % radios.length];
    if (next === undefined) return;
    next.focus();
    next.click();
  });

  const state = useMemo<RadioGroupState>(
    () => ({ value, onChange, tabbable: values.includes(value) ? value : values[0], register }),
    [value, onChange, values, register],
  );

  return (
    <View {...webHookProps(webHook ? `radio-group ${webHook}` : 'radio-group')} style={[rootBase, style]}>
      {label ? (
        <FieldLabel id={labelId} size="sm" theme={theme}>{label}</FieldLabel>
      ) : null}
      {description ? <FieldMessage id={descriptionId} tone="description" size="sm" theme={theme}>{description}</FieldMessage> : null}
      <View
        ref={host}
        role="radiogroup"
        aria-labelledby={label ? labelId : undefined}
        aria-describedby={description ? descriptionId : undefined}
        style={groupBase}
      >
        <RadioGroupContext.Provider value={state}>{children}</RadioGroupContext.Provider>
      </View>
    </View>
  );
}

export interface RadioProps {
  value: string;
  label: string;
  /** A quieter line under the label; the radio is described by it. */
  description?: string;
  size?: SizeKey;
  disabled?: boolean;
  /** Grows the row to the 44px minimum touch height with the whole row tappable. */
  touch?: boolean;
  id?: string;
  testID?: string;
}

/** Mantine's Radio: a circle and its label, selected by pressing either. */
export function Radio({ value, label, description, size = 'sm', disabled = false, touch: touchProp = false, id, testID }: RadioProps) {
  const narrow = useNarrow();
  const touch = touchProp || narrow;
  const theme = useTheme();
  const group = useContext(RadioGroupContext);
  const generated = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const labelId = `${id ?? `ui-radio-${generated}`}-label`;
  const descriptionId = `${id ?? `ui-radio-${generated}`}-description`;
  const circleRef = useRef<ComponentRef<typeof Pressable>>(null);
  const register = group?.register;
  useLayoutEffect(() => register?.(value), [register, value]);

  const checked = group?.value === value;
  // react-native-web hands a Pressable its press config in a passive effect, so a press
  // right after a state change can see stale props. Read the latest from a ref instead.
  const latest = useRef({ disabled, value, onChange: group?.onChange });
  useLayoutEffect(() => {
    latest.current = { disabled, value, onChange: group?.onChange };
  });
  const select = useCallback(() => {
    const current = latest.current;
    if (!current.disabled) current.onChange?.(current.value);
  }, []);
  useDomAttributes(circleRef, { 'aria-disabled': disabled ? 'true' : undefined });
  const circle = theme.rem(CIRCLE[size]);
  const dot = theme.rem(DOT[size]);
  const lineHeight = theme.rem(LABEL_LINE[size]);
  const accent = theme.color('--stock-primary-color-filled');

  // Like Mantine, an outer root holds the row (its "body") of circle and label.
  // The whole row is pressable, so the label text and the space around the circle
  // select the option too; pressing it also puts focus on the circle.
  return (
    <View {...webHookProps('radio-root')} style={rootRow}>
      <Pressable
        tabIndex={-1}
        role="none"
        onPress={() => {
          select();
          circleRef.current?.focus?.();
        }}
        {...webHookProps('radio-row')}
        style={[
          rowBase,
          touch ? { minHeight: 44, alignItems: 'flex-start' } : { alignItems: 'stretch' },
          webStyle({ cursor: disabled ? 'not-allowed' : 'pointer' }),
        ]}
      >
        <Pressable
          ref={circleRef}
          id={id}
          testID={testID}
          role="radio"
          aria-checked={checked}
          aria-labelledby={labelId}
          aria-describedby={description ? descriptionId : undefined}
          tabIndex={disabled ? -1 : group?.tabbable === value ? 0 : -1}
          onPress={select}
          {...focusRingProps()}
          style={[
            circleBase,
            {
              width: circle,
              height: circle,
              borderRadius: circle,
              borderWidth: theme.rem(1),
              borderStyle: 'solid',
              borderColor: disabled
                ? theme.color('--stock-color-disabled-border')
                : checked
                  ? accent
                  : theme.color('--ui-input-bd'),
              backgroundColor: disabled
                ? theme.color('--stock-color-disabled')
                : checked
                  ? accent
                  : theme.color('--ui-input-bg'),
              // Centers the circle in the 44px row; 15/16 is the rem scale that sized the circle.
              marginTop: touch ? (44 - CIRCLE[size] * (15 / 16)) / 2 : 0,
            },
            webStyle({ cursor: disabled ? 'not-allowed' : 'pointer' }),
          ]}
        >
          {checked ? (
            <RadioDot
              size={dot}
              color={disabled ? theme.color('--stock-color-disabled-color') : theme.color('--stock-color-white')}
            />
          ) : null}
        </Pressable>
        <View
          {...webHookProps('radio-label')}
          style={[
            labelBase,
            {
              paddingLeft: theme.length('--stock-spacing-sm'),
              minHeight: touch ? 44 : undefined,
              justifyContent: touch ? 'center' : 'flex-start',
            },
          ]}
        >
          <NativeText
            id={labelId}
            style={[
              labelText,
              {
                fontSize: theme.length(`--stock-font-size-${size}`),
                lineHeight,
                color: disabled ? theme.color('--stock-color-disabled-color') : theme.inheritedColor,
              },
            ]}
          >
            {label}
          </NativeText>
          {description ? (
            <View style={{ marginTop: theme.lengthTimes('--stock-spacing-xs', 0.5) }}>
              <FieldMessage id={descriptionId} tone="description" size={size} theme={theme}>{description}</FieldMessage>
            </View>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
}

const rootBase = webStyle({ display: 'block', lineHeight: 'var(--stock-line-height)' });
const groupBase = webStyle({ display: 'block' });
const rootRow: ViewStyle = { width: '100%' };
const rowBase: ViewStyle = { flexDirection: 'row', width: '100%' };
const circleBase: ViewStyle = { alignItems: 'center', justifyContent: 'center', flexGrow: 0, flexShrink: 0 };
const labelBase: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 };
const labelText = webStyle({ display: 'block', fontFamily: 'inherit', whiteSpace: 'normal', WebkitTapHighlightColor: 'transparent' });
