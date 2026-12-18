import { useId, useImperativeHandle, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Text as NativeText, TextInput as NativeTextInput, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useDomAttributes, useTheme, webHookProps, webProps, webStyle, type Theme } from '../theme';
import type { SizeKey } from '../theme/themeVars';

// Mantine's --input-height-* in design pixels.
const HEIGHT: Record<SizeKey, number> = { xs: 30, sm: 36, md: 42, lg: 50, xl: 60 };

/** The design-pixel height a size gives an input. */
export function inputHeight(size: SizeKey): number {
  return HEIGHT[size];
}

export interface TextInputProps {
  value: string;
  onChangeText: (text: string) => void;
  label?: string;
  description?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  /** Keeps the value and focus but refuses typing (a field while its value is checked). */
  readOnly?: boolean;
  size?: SizeKey;
  /**
   * Raises the field's minimum height to a literal 44px, the touch target the
   * invite page asks for on a phone. Padding, text, and borders stay at the size's.
   */
  touch?: boolean;
  placeholder?: string;
  /** Form field name; password managers and form posts read it. Web only. */
  name?: string;
  /** `email` brings up the email keyboard and, on the web, `type="email"`. */
  type?: 'text' | 'email' | 'date';
  autoComplete?: 'username' | 'current-password' | 'new-password' | 'email' | 'name' | 'off';
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  spellCheck?: boolean;
  id?: string;
  testID?: string;
  webHook?: string;
  /** Web-only CSS and test hook on the field element itself (`data-ui`). */
  inputWebHook?: string;
  'aria-label'?: string;
  /** Shared by PasswordInput: a control laid over the right end of the field. */
  rightSection?: ReactNode;
  /** Width of that control, in design pixels; defaults to the field height minus its borders. */
  rightSectionWidth?: number;
  /** A decorative icon laid over the left end of the field. */
  leftSection?: ReactNode;
  secureTextEntry?: boolean;
  onBlur?: () => void;
  onFocus?: () => void;
  /**
   * A key pressed in the field. `preventDefault` stops the browser's own handling
   * (a form submit on Enter). On native only Enter, Backspace and a few others arrive.
   */
  onKeyDown?: (key: string, preventDefault: () => void) => void;
  autoFocus?: boolean;
  /** The on-screen keyboard to bring up. */
  inputMode?: 'text' | 'numeric' | 'decimal' | 'email';
  enterKeyHint?: 'done' | 'go' | 'next' | 'search' | 'send';
  /** Marks the field invalid when its error shows elsewhere (an inline message the caller lays out). */
  'aria-invalid'?: boolean;
  /** Extra ids that describe the field, added to its own description and error. */
  'aria-describedby'?: string;
  /** Extra DOM attributes on the `<input>` (a combobox's ARIA state). Web only. */
  inputAttributes?: Record<string, string | boolean | undefined>;
  /** Focus and blur the field from outside. */
  ref?: Ref<TextInputHandle>;
  style?: StyleProp<ViewStyle>;
}

export interface TextInputHandle {
  focus(): void;
  blur(): void;
}

/** Mantine's field label: a bold label, with a red asterisk when required. */
export function FieldLabel({ id, htmlFor, size, required, theme, children }: {
  id: string;
  htmlFor?: string;
  size: SizeKey;
  required?: boolean;
  theme: Theme;
  children: ReactNode;
}) {
  const ref = useRef<ComponentRef<typeof NativeText>>(null);
  useDomAttributes(ref, { for: htmlFor });
  const fontSize = theme.length(`--stock-font-size-${size}`);
  return (
    <NativeText
      ref={ref}
      id={id}
      {...webProps({ role: 'label' })}
      style={[
        labelBase,
        {
          fontSize,
          lineHeight: theme.lineHeight('--stock-line-height', fontSize),
          fontWeight: String(theme.number('--stock-font-weight-medium')) as TextStyle['fontWeight'],
          color: theme.color('--stock-color-text'),
        },
      ]}
    >
      {children}
      {required ? (
        <NativeText aria-hidden style={{ color: theme.color('--stock-color-error') }}>{' *'}</NativeText>
      ) : null}
    </NativeText>
  );
}

/** Mantine's field message: the description or the error under a field. */
export function FieldMessage({ id, tone, size, theme, children }: {
  id: string;
  tone: 'error' | 'description';
  size: SizeKey;
  theme: Theme;
  children: ReactNode;
}) {
  return (
    <NativeText
      id={id}
      style={[
        messageBase,
        {
          // A surface may darken its errors for contrast (`--ui-field-error`).
          color: tone === 'error' ? theme.override('--ui-field-error', theme.color('--stock-color-error')) : theme.color('--stock-color-dimmed'),
          fontSize: theme.lengthMinus(`--stock-font-size-${size}`, 2),
        },
      ]}
    >
      {children}
    </NativeText>
  );
}

/** Mantine's TextInput: a labelled single-line field in the app's input style. */
export function TextInput({
  value,
  onChangeText,
  label,
  description,
  error,
  required = false,
  disabled = false,
  readOnly = false,
  size = 'sm',
  touch,
  placeholder,
  name,
  type = 'text',
  autoComplete,
  autoCapitalize,
  autoCorrect,
  spellCheck,
  id,
  testID,
  webHook,
  inputWebHook,
  'aria-label': ariaLabel,
  rightSection,
  rightSectionWidth,
  leftSection,
  secureTextEntry,
  onBlur,
  onFocus,
  onKeyDown,
  autoFocus,
  inputMode,
  enterKeyHint,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  inputAttributes,
  ref,
  style,
}: TextInputProps) {
  const theme = useTheme();
  const generated = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const inputId = id ?? `ui-input-${generated}`;
  const labelId = `${inputId}-label`;
  const descriptionId = `${inputId}-description`;
  const errorId = `${inputId}-error`;
  const input = useRef<ComponentRef<typeof NativeTextInput>>(null);
  const [focused, setFocused] = useState(false);
  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus(),
    blur: () => input.current?.blur(),
  }), []);

  // A date field is a native date input on the web; native falls back to plain text.
  useDomAttributes(input, { name, required, ...(type === 'date' ? { type: 'date' } : {}), ...inputAttributes });

  const height = inputHeight(size);
  const fontSize = theme.length(`--stock-font-size-${size}`);
  const hasError = error !== undefined && error !== '';
  const borderColor = hasError
    ? theme.color('--stock-color-error')
    : focused
      ? theme.color('--ui-input-bd-focus')
      : theme.color('--ui-input-bd');
  const describedBy = [description ? descriptionId : '', hasError ? errorId : '', ariaDescribedBy ?? ''].filter(Boolean).join(' ') || undefined;
  const sectionWidth = rightSectionWidth ?? (touch && rightSection ? 44 : height - 2);
  const sectionLength = touch && rightSection ? theme.px(sectionWidth) : theme.rem(sectionWidth);

  return (
    <View
      {...webHookProps(webHook)}
      style={[rootBase, style]}
    >
      {label ? (
        <FieldLabel id={labelId} htmlFor={inputId} size={size} required={required} theme={theme}>{label}</FieldLabel>
      ) : null}
      {description ? <FieldMessage id={descriptionId} tone="description" size={size} theme={theme}>{description}</FieldMessage> : null}
      <View
        style={[
          wrapperBase,
          {
            marginTop: description ? theme.lengthTimes('--stock-spacing-xs', 0.5) : 0,
            marginBottom: hasError ? theme.lengthTimes('--stock-spacing-xs', 0.5) : 0,
          },
        ]}
      >
        <NativeTextInput
          ref={input}
          id={inputId}
          testID={testID}
          value={value}
          onChangeText={onChangeText}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          onKeyPress={onKeyDown ? (event) => onKeyDown(event.nativeEvent.key, () => event.preventDefault()) : undefined}
          autoFocus={autoFocus}
          enterKeyHint={enterKeyHint}
          placeholder={placeholder}
          placeholderTextColor={theme.color('--stock-color-placeholder')}
          editable={!disabled && !readOnly}
          inputMode={inputMode ?? (type === 'email' ? 'email' : undefined)}
          secureTextEntry={secureTextEntry}
          autoComplete={autoComplete}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          spellCheck={spellCheck}
          aria-label={ariaLabel}
          aria-labelledby={label && !ariaLabel ? labelId : undefined}
          aria-invalid={hasError || ariaInvalid || undefined}
          aria-required={required || undefined}
          {...webProps({ 'aria-describedby': describedBy, disabled: disabled || undefined })}
          {...webHookProps(inputWebHook)}
          style={[
            inputBase,
            {
              height: theme.rem(height),
              minHeight: touch ? theme.px(44) : theme.rem(height),
              paddingLeft: leftSection ? theme.rem(height) : theme.rem(height / 3),
              paddingRight: rightSection ? sectionLength : theme.rem(height / 3),
              borderWidth: theme.rem(1),
              borderStyle: 'solid',
              borderColor,
              borderRadius: theme.length('--stock-radius-default'),
              backgroundColor: disabled ? theme.color('--stock-color-disabled') : theme.color('--ui-input-bg'),
              color: disabled
                ? theme.color('--stock-color-disabled-color')
                : hasError
                  ? theme.color('--stock-color-error')
                  : theme.color('--stock-color-text'),
              fontSize,
              lineHeight: theme.rem(height - 2),
              opacity: disabled ? 0.6 : 1,
            },
            webStyle({ cursor: disabled ? 'not-allowed' : 'text' }),
          ]}
        />
        {leftSection ? (
          <View pointerEvents="none" style={[sectionBase, { width: theme.rem(height), top: 0, bottom: 0, left: 0 }]}>
            {leftSection}
          </View>
        ) : null}
        {rightSection ? (
          <View
            pointerEvents="box-none"
            style={[
              sectionBase,
              {
                width: sectionLength,
                top: theme.rem(1),
                bottom: theme.rem(1),
                right: theme.rem(1),
                borderTopRightRadius: theme.length('--stock-radius-default'),
                borderBottomRightRadius: theme.length('--stock-radius-default'),
              },
            ]}
          >
            {rightSection}
          </View>
        ) : null}
      </View>
      {hasError ? <FieldMessage id={errorId} tone="error" size={size} theme={theme}>{error}</FieldMessage> : null}
    </View>
  );
}

// Mantine's wrapper is a plain block with the body line height, so an inline-block
// label sits on the same baseline grid as the field below it.
const rootBase = webStyle({ display: 'block', lineHeight: 'var(--stock-line-height)' });
const wrapperBase = [{ position: 'relative' } as ViewStyle, webStyle({ display: 'block' })];
const labelBase = webStyle({
  display: 'inline-block',
  fontFamily: 'inherit',
  overflowWrap: 'break-word',
  cursor: 'default',
  WebkitTapHighlightColor: 'transparent',
});
const messageBase = webStyle({
  display: 'block',
  fontFamily: 'inherit',
  lineHeight: '1.2',
  margin: '0',
  padding: '0',
  wordWrap: 'break-word',
});
const inputBase = [
  { width: '100%' } as TextStyle,
  webStyle({
    display: 'block',
    fontFamily: 'var(--stock-font-family)',
    outlineStyle: 'none',
    appearance: 'none',
    WebkitTapHighlightColor: 'transparent',
  }),
];
const sectionBase = [
  { position: 'absolute', alignItems: 'center', justifyContent: 'center' } as ViewStyle,
  webStyle({ zIndex: 1 }),
];
