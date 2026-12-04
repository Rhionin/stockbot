import { useId, useRef, useState, type ComponentRef } from 'react';
import { Pressable, Text as NativeText, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useDomEvent, useTheme, webHookProps, webProps, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { ChevronIcon } from './ChevronIcon';
import { TextInput } from './TextInput';

export interface ComboboxOption {
  value: string;
  label: string;
}

export interface ComboboxProps {
  /** The text in the field (the search). */
  value: string;
  onChangeText: (text: string) => void;
  options: ReadonlyArray<ComboboxOption>;
  /** A choice from the list, by mouse, touch, or Enter on the highlighted option. */
  onOptionSubmit: (value: string) => void;
  /** The chosen option, marked in the list. */
  selectedValue?: string;
  /** Shown in the open list when there are no options ("No matching products."). */
  emptyMessage?: string;
  label?: string;
  placeholder?: string;
  size?: SizeKey;
  disabled?: boolean;
  /** Mantine's Combobox.Chevron at the right of the field. */
  withChevron?: boolean;
  id?: string;
  'aria-label'?: string;
  /** Web-only CSS hook on the field's wrapper. */
  webHook?: string;
  /** Web-only CSS hook on the open list, which a page can place itself (`[data-ui~='combobox-dropdown']`). */
  dropdownWebHook?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Mantine's searchable Combobox: a text field that filters a list below it. The
 * field is a `combobox` that owns a `listbox` of `option`s; the arrow keys move a
 * highlight (`aria-activedescendant`), Enter picks it, Escape closes the list. The
 * list opens on focus, a click, or typing, and closes on blur. It is not portaled,
 * so a clipping parent must let it overflow.
 */
export function Combobox({
  value,
  onChangeText,
  options,
  onOptionSubmit,
  selectedValue,
  emptyMessage,
  label,
  placeholder,
  size = 'sm',
  disabled = false,
  withChevron = false,
  id,
  'aria-label': ariaLabel,
  webHook,
  dropdownWebHook,
  style,
}: ComboboxProps) {
  const theme = useTheme();
  const listId = `ui-combobox-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const root = useRef<ComponentRef<typeof View>>(null);
  const list = useRef<ComponentRef<typeof View>>(null);
  const [opened, setOpened] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const open = opened && !disabled;
  const shown = open && (options.length > 0 || emptyMessage !== undefined);
  const active = open && highlight >= 0 && highlight < options.length ? highlight : -1;
  const optionId = (index: number) => `${listId}-option-${String(index)}`;
  const fontSize = theme.length(`--mantine-font-size-${size}`);

  // A press on the list would blur the field and close the list before the press lands.
  useDomEvent(list, 'mousedown', (event) => event.preventDefault());
  // A click on the field opens the list, as focus does (the field may already have focus).
  useDomEvent(root, 'click', (event) => {
    const box = list.current as unknown as HTMLElement | null;
    if (disabled || (box !== null && event.target instanceof Node && box.contains(event.target))) return;
    setOpened(true);
  });

  const close = () => {
    setOpened(false);
    setHighlight(-1);
  };
  const submit = (option: ComboboxOption) => {
    close();
    onOptionSubmit(option.value);
  };

  return (
    <View ref={root} {...webHookProps(webHook)} style={[{ position: 'relative' }, style]}>
      <TextInput
        id={id}
        label={label}
        aria-label={ariaLabel}
        placeholder={placeholder}
        size={size}
        disabled={disabled}
        value={value}
        autoComplete="off"
        onChangeText={(text) => {
          onChangeText(text);
          setOpened(true);
          setHighlight(-1);
        }}
        onFocus={() => setOpened(true)}
        onBlur={close}
        onKeyDown={(key, preventDefault) => {
          if (key === 'ArrowDown' || key === 'ArrowUp') {
            preventDefault();
            setOpened(true);
            if (options.length === 0) return;
            const step = key === 'ArrowDown' ? 1 : -1;
            setHighlight((current) => (current < 0 ? (step === 1 ? 0 : options.length - 1) : (current + step + options.length) % options.length));
          } else if (key === 'Enter' && active >= 0) {
            preventDefault();
            const option = options[active];
            if (option) submit(option);
          } else if (key === 'Escape' && open) {
            preventDefault();
            close();
          }
        }}
        inputAttributes={{
          role: 'combobox',
          'aria-autocomplete': 'list',
          'aria-expanded': shown ? 'true' : 'false',
          'aria-controls': shown ? listId : undefined,
          'aria-activedescendant': active >= 0 ? optionId(active) : undefined,
        }}
        rightSection={withChevron ? (
          <View pointerEvents="none" style={[chevronBox, { width: theme.rem(16), height: theme.rem(16) }]}>
            <ChevronIcon direction="down" />
          </View>
        ) : undefined}
      />
      {shown ? (
        <View
          ref={list}
          id={listId}
          {...webProps({ role: 'listbox' })}
          {...webHookProps(['combobox-dropdown', dropdownWebHook].filter(Boolean).join(' '))}
          style={[
            dropdownBase,
            {
              top: '100%',
              marginTop: theme.rem(4),
              padding: theme.rem(4),
              borderRadius: theme.length('--mantine-radius-default'),
              borderWidth: theme.rem(1),
              borderStyle: 'solid',
              borderColor: theme.color('--ui-popover-border'),
              backgroundColor: theme.color('--ui-popover-bg'),
            },
            webStyle({ boxShadow: 'var(--mantine-shadow-md)', maxHeight: '15rem', overflowY: 'auto' }),
          ]}
        >
          {options.length === 0 ? (
            <NativeText style={[optionText, { fontSize, color: theme.color('--mantine-color-dimmed'), textAlign: 'center', paddingVertical: theme.rem(6) }]}>
              {emptyMessage}
            </NativeText>
          ) : options.map((option, index) => (
            <Pressable
              key={option.value}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              onPress={() => submit(option)}
              onHoverIn={() => setHighlight(index)}
              {...webProps({ dataSet: { checked: option.value === selectedValue ? 'true' : undefined } })}
              style={[
                optionBase,
                {
                  paddingVertical: theme.rem(6),
                  paddingHorizontal: theme.rem(10),
                  borderRadius: theme.length('--mantine-radius-sm'),
                  backgroundColor: index === active ? theme.color('--ui-menu-item-hover') : 'transparent',
                },
              ]}
            >
              <NativeText
                style={[
                  optionText,
                  {
                    fontSize,
                    color: theme.color('--mantine-color-text'),
                    fontWeight: (option.value === selectedValue ? '600' : '400') as TextStyle['fontWeight'],
                  },
                ]}
              >
                {option.label}
              </NativeText>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const chevronBox: ViewStyle = { alignItems: 'center', justifyContent: 'center', alignSelf: 'center' };
const dropdownBase: ViewStyle = { position: 'absolute', left: 0, right: 0, zIndex: 300 };
const optionBase = [{ flexDirection: 'row', alignItems: 'center' } as ViewStyle, webStyle({ cursor: 'pointer' })];
const optionText = [{} as TextStyle, webStyle({ fontFamily: 'inherit', userSelect: 'none' })];
