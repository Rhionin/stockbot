// Native Select: a field that opens the options in a sheet. The web twin is Select.web.tsx.
import { useId, useState } from 'react';
import { Modal as NativeModal, Pressable, ScrollView, Text as NativeText, View, type TextStyle, type ViewStyle } from 'react-native';
import { useTheme } from '../theme';
import { FieldLabel, FieldMessage, inputHeight } from './TextInput';
import { normalizeOptions, type SelectProps } from './selectTypes';

export type { SelectOption, SelectProps } from './selectTypes';

/** A single choice from a list, in the app's field style; the options open in a sheet. */
export function Select({
  data,
  value,
  onChange,
  label,
  description,
  error,
  placeholder,
  allowDeselect = false,
  required = false,
  disabled = false,
  size = 'sm',
  touch,
  'aria-label': ariaLabel,
  id,
  testID,
  style,
}: SelectProps) {
  const theme = useTheme();
  const generated = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const selectId = id ?? `ui-select-${generated}`;
  const [open, setOpen] = useState(false);
  const options = normalizeOptions(data);
  const chosen = options.find((option) => option.value === value);
  const hasError = error !== undefined && error !== '';
  const height = inputHeight(size);
  const fontSize = theme.length(`--mantine-font-size-${size}`);
  const pick = (next: string | null) => {
    setOpen(false);
    if (next !== (chosen?.value ?? null)) onChange(next);
  };
  const row = (key: string, text: string, next: string | null, rowDisabled?: boolean) => (
    <Pressable
      key={key}
      role="menuitem"
      disabled={rowDisabled}
      onPress={() => pick(next)}
      style={[rowBase, { opacity: rowDisabled ? 0.5 : 1, backgroundColor: next === (chosen?.value ?? null) ? theme.color('--ui-menu-item-hover') : 'transparent' }]}
    >
      <NativeText style={{ fontSize, color: theme.color('--mantine-color-text') }}>{text}</NativeText>
    </Pressable>
  );

  return (
    <View style={style}>
      {label ? (
        <FieldLabel id={`${selectId}-label`} size={size} required={required} theme={theme}>{label}</FieldLabel>
      ) : null}
      {description ? <FieldMessage id={`${selectId}-description`} tone="description" size={size} theme={theme}>{description}</FieldMessage> : null}
      <Pressable
        testID={testID}
        role="combobox"
        aria-label={ariaLabel ?? label}
        aria-expanded={open}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={[
          fieldBase,
          {
            minHeight: touch ? Math.max(44, theme.rem(height)) : theme.rem(height),
            paddingHorizontal: theme.rem(height / 3),
            borderWidth: theme.rem(1),
            borderColor: hasError ? theme.color('--mantine-color-error') : theme.color('--ui-input-bd'),
            borderRadius: theme.length('--mantine-radius-default'),
            backgroundColor: disabled ? theme.color('--mantine-color-disabled') : theme.color('--ui-input-bg'),
            opacity: disabled ? 0.6 : 1,
          },
        ]}
      >
        <NativeText
          numberOfLines={1}
          style={[labelText, { fontSize, color: chosen ? theme.color('--mantine-color-text') : theme.color('--mantine-color-placeholder') }]}
        >
          {chosen?.label ?? placeholder ?? ''}
        </NativeText>
        <NativeText aria-hidden style={{ fontSize, color: theme.color('--mantine-color-dimmed') }}>{'▾'}</NativeText>
      </Pressable>
      {hasError ? <FieldMessage id={`${selectId}-error`} tone="error" size={size} theme={theme}>{error}</FieldMessage> : null}
      <NativeModal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={backdrop} onPress={() => setOpen(false)}>
          <View pointerEvents="none" style={dim} />
          <View style={[sheet, { backgroundColor: theme.color('--ui-popover-bg'), borderRadius: theme.length('--mantine-radius-default') }]}>
            <ScrollView>
              {allowDeselect && placeholder !== undefined ? row('__placeholder', placeholder, null) : null}
              {options.map((option) => row(option.value, option.label, option.value, option.disabled))}
            </ScrollView>
          </View>
        </Pressable>
      </NativeModal>
    </View>
  );
}

const fieldBase: ViewStyle = { flexDirection: 'row', alignItems: 'center', borderStyle: 'solid' };
const labelText: TextStyle = { flex: 1 };
const rowBase: ViewStyle = { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' };
const backdrop: ViewStyle = { flex: 1, justifyContent: 'center', padding: 24 };
const dim: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'black', opacity: 0.6 };
const sheet: ViewStyle = { maxHeight: '70%', paddingVertical: 8 };
