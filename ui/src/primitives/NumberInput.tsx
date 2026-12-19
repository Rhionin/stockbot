import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme, webProps, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { ChevronIcon } from './ChevronIcon';
import { TextInput, inputHeight, type TextInputHandle } from './TextInput';

/** A number, `''` when the field is empty, or the text while it is not yet a number ("1."). */
export type NumberInputValue = number | string;

export interface NumberInputProps {
  /** Controlled value. Leave it out and pass `defaultValue` for an uncontrolled field. */
  value?: NumberInputValue;
  defaultValue?: NumberInputValue;
  onChange?: (value: NumberInputValue) => void;
  min?: number;
  max?: number;
  step?: number;
  allowDecimal?: boolean;
  /** Most digits kept after the point. */
  decimalScale?: number;
  /** `blur` (default) pulls an out-of-range number into range when the field loses focus; `none` leaves it. */
  clampBehavior?: 'blur' | 'none';
  /** Hides the step buttons at the right end. */
  hideControls?: boolean;
  label?: string;
  description?: string;
  error?: string;
  size?: SizeKey;
  placeholder?: string;
  id?: string;
  testID?: string;
  webHook?: string;
  inputWebHook?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  /** Called with the field's text as it stands when focus leaves. */
  onBlur?: (text: string) => void;
  onKeyDown?: (key: string, preventDefault: () => void) => void;
  autoFocus?: boolean;
  inputMode?: 'numeric' | 'decimal';
  enterKeyHint?: 'done' | 'go' | 'next' | 'search' | 'send';
  /** Shown at the right end in place of the step buttons (a unit). */
  rightSection?: ReactNode;
  ref?: Ref<TextInputHandle>;
  style?: StyleProp<ViewStyle>;
}

function toText(value: NumberInputValue | undefined): string {
  return value === undefined ? '' : String(value);
}

function parse(text: string): NumberInputValue {
  if (text === '') return '';
  if (text === '-' || text.endsWith('.')) return text;
  const number = Number(text);
  return Number.isFinite(number) ? number : text;
}

/**
 * A field for a number: it takes digits (and a point when `allowDecimal`) only,
 * brings up the number keyboard, and has step buttons unless `hideControls`.
 */
export function NumberInput({
  value,
  defaultValue,
  onChange,
  min,
  max,
  step = 1,
  allowDecimal = true,
  decimalScale,
  clampBehavior = 'blur',
  hideControls = false,
  size = 'sm',
  onBlur,
  inputMode,
  rightSection,
  style,
  ...field
}: NumberInputProps) {
  const theme = useTheme();
  const controlled = value !== undefined;
  const [text, setText] = useState(() => toText(controlled ? value : defaultValue));
  const textRef = useRef(text);
  useEffect(() => {
    textRef.current = text;
  }, [text]);

  // A new value from the caller (a reset, a server reply) replaces the text,
  // unless it is what the text already says.
  useEffect(() => {
    if (!controlled) return;
    const current = parse(textRef.current);
    if (current !== value && !(typeof value === 'number' && Number(textRef.current) === value && textRef.current !== '')) {
      setText(toText(value));
    }
  }, [controlled, value]);

  const commit = (next: string) => {
    setText(next);
    onChange?.(parse(next));
  };

  const accept = (typed: string) => {
    const negative = min === undefined || min < 0;
    let cleaned = typed.replace(',', '.');
    // A whole-number field keeps the whole part of a typed or pasted decimal ("2.5" is 2).
    if (!allowDecimal && /^-?\d+\.\d*$/.test(cleaned)) cleaned = cleaned.slice(0, cleaned.indexOf('.'));
    const pattern = allowDecimal ? /^-?\d*\.?\d*$/ : /^-?\d*$/;
    if (!pattern.test(cleaned)) return;
    if (!negative && cleaned.startsWith('-')) return;
    if (decimalScale !== undefined && cleaned.includes('.')) {
      const [whole = '', fraction = ''] = cleaned.split('.');
      if (decimalScale === 0) cleaned = whole;
      else cleaned = `${whole}.${fraction.slice(0, decimalScale)}`;
    }
    commit(cleaned);
  };

  const clamp = (number: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, number));

  const stepBy = (direction: 1 | -1) => {
    const current = Number(textRef.current);
    const base = textRef.current === '' || !Number.isFinite(current) ? (min ?? 0) - (direction === 1 ? step : -step) : current;
    const next = clamp(base + direction * step);
    commit(String(Number(next.toFixed(10))));
  };

  const blur = () => {
    let finalText = textRef.current;
    if (clampBehavior === 'blur' && finalText !== '') {
      const number = Number(finalText);
      if (Number.isFinite(number) && clamp(number) !== number) {
        finalText = String(clamp(number));
        commit(finalText);
      } else if (finalText.endsWith('.') || finalText === '-') {
        finalText = finalText === '-' ? '' : finalText.slice(0, -1);
        commit(finalText);
      }
    }
    onBlur?.(finalText);
  };

  const height = inputHeight(size);
  const controls = hideControls || rightSection ? null : (
    <View style={[controlsBase, { borderLeftWidth: theme.rem(1), borderColor: theme.color('--ui-input-bd') }]}>
      {([1, -1] as const).map((direction) => (
        <Pressable
          key={direction}
          // The field's own arrow keys step it; the buttons are for a pointer or a touch.
          {...webProps({ tabIndex: -1, 'aria-hidden': true })}
          onPress={() => stepBy(direction)}
          style={[
            controlBase,
            { width: theme.rem(height * 0.55), height: '50%' },
            webStyle({ cursor: 'pointer', color: 'var(--stock-color-dimmed)' }),
          ]}
        >
          <ChevronIcon direction={direction === 1 ? 'up' : 'down'} size={size === 'xs' ? '0.75rem' : '0.875rem'} />
        </Pressable>
      ))}
    </View>
  );

  return (
    <TextInput
      {...field}
      size={size}
      style={style}
      value={text}
      onChangeText={accept}
      onBlur={blur}
      onKeyDown={(key, preventDefault) => {
        if (key === 'ArrowUp' || key === 'ArrowDown') {
          preventDefault();
          stepBy(key === 'ArrowUp' ? 1 : -1);
          return;
        }
        field.onKeyDown?.(key, preventDefault);
      }}
      inputMode={inputMode ?? (allowDecimal ? 'decimal' : 'numeric')}
      rightSection={rightSection ?? controls ?? undefined}
      rightSectionWidth={controls ? height * 0.55 : undefined}
    />
  );
}

const controlsBase: ViewStyle = { height: '100%', alignSelf: 'flex-end' };
const controlBase: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
