import { createElement, useRef } from 'react';
import { View } from 'react-native';
import { ActionIcon } from './ActionIcon';
import { CloseIcon } from './CloseIcon';
import { TextInput, type TextInputHandle } from './TextInput';
import type { StyleProp, ViewStyle } from 'react-native';

export interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** Accessible name; the field shows no visible label. */
  label: string;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
}

function MagnifierIcon() {
  return createElement(
    'svg',
    { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', 'aria-hidden': true, style: { color: 'var(--stock-color-dimmed)' } },
    createElement('circle', { cx: 11, cy: 11, r: 7 }),
    createElement('path', { d: 'm20 20-3.5-3.5' }),
  );
}

/** A search box: magnifier, hidden label, and a × that clears it and keeps focus. */
export function SearchField({ value, onChange, label, placeholder = 'Search', style }: SearchFieldProps) {
  const input = useRef<TextInputHandle>(null);
  const clear = () => {
    onChange('');
    input.current?.focus();
  };
  return (
    <TextInput
      ref={input}
      size="md"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChangeText={onChange}
      autoComplete="off"
      inputMode="text"
      enterKeyHint="search"
      inputWebHook="search-field-input"
      inputAttributes={{ type: 'search', inputmode: 'search' }}
      leftSection={<MagnifierIcon />}
      rightSection={value === '' ? undefined : (
        <ActionIcon aria-label="Clear search" variant="subtle" color="gray" size={44} onPress={clear}>
          <View style={{ width: 20, height: 20, alignItems: 'center', justifyContent: 'center' }}><CloseIcon size="100%" /></View>
        </ActionIcon>
      )}
      rightSectionWidth={44}
      onKeyDown={(key, preventDefault) => {
        if (key === 'Escape' && value !== '') {
          preventDefault();
          clear();
        }
      }}
      style={style}
    />
  );
}
