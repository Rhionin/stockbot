import { useCallback, useId, useLayoutEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Pressable, Text as NativeText, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { focusRingProps, useDomAttributes, useTheme, webHookProps, webProps, webStyle } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { CheckIcon } from './CheckIcon';
import { marginStyle, type MarginProps } from './spacing';

// Mantine's --checkbox-size-* in design pixels (the label's size follows it).
const BOX: Record<SizeKey, number> = { xs: 16, sm: 20, md: 24, lg: 30, xl: 36 };
const LABEL_LINE: Record<SizeKey, number> = { xs: 16, sm: 20, md: 24, lg: 30, xl: 36 };

export interface CheckboxProps extends MarginProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Text, or a node (a name with a quieter reason beside it). */
  label?: ReactNode;
  'aria-label'?: string;
  'aria-describedby'?: string;
  size?: SizeKey;
  disabled?: boolean;
  id?: string;
  testID?: string;
  webHook?: string;
  /** Web only: keeps a press on the box from reaching a parent's pointer handler (a row's long-press). */
  stopPointerDown?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Mantine's Checkbox: a box and an optional label, toggled by pressing either.
 * On the web it is a `role="checkbox"` element. A surface can darken the unchecked
 * border (for contrast) by setting `--ui-checkbox-bd` on it from CSS.
 */
export function Checkbox({
  checked,
  onChange,
  label,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  size = 'sm',
  disabled = false,
  id,
  testID,
  webHook,
  stopPointerDown,
  style,
  ...margins
}: CheckboxProps) {
  const theme = useTheme();
  const generated = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const labelId = `${id ?? `ui-checkbox-${generated}`}-label`;
  const box = useRef<ComponentRef<typeof Pressable>>(null);
  // react-native-web hands a Pressable its press config in a passive effect, so a press
  // right after a state change can see stale props. Read the latest from a ref instead.
  const latest = useRef({ disabled, checked, onChange });
  useLayoutEffect(() => {
    latest.current = { disabled, checked, onChange };
  });
  const toggle = useCallback(() => {
    const current = latest.current;
    if (!current.disabled) current.onChange(!current.checked);
  }, []);
  useDomAttributes(box, { 'aria-disabled': disabled ? 'true' : undefined });
  const boxSize = theme.rem(BOX[size]);
  const accent = theme.color('--mantine-primary-color-filled');

  const boxElement = (
    <Pressable
      ref={box}
      id={id}
      testID={testID}
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={label !== undefined && ariaLabel === undefined ? labelId : undefined}
      tabIndex={disabled ? -1 : 0}
      onPress={toggle}
      {...webProps({ 'aria-describedby': ariaDescribedBy })}
      {...(stopPointerDown ? webProps({ onPointerDown: (event: { stopPropagation: () => void }) => event.stopPropagation() }) : {})}
      {...focusRingProps()}
      style={[
        boxBase,
        {
          width: boxSize,
          height: boxSize,
          borderRadius: theme.length('--mantine-radius-default'),
          borderWidth: theme.rem(1),
          borderStyle: 'solid',
          borderColor: disabled
            ? theme.color('--mantine-color-disabled-border')
            : checked
              ? accent
              : theme.override('--ui-checkbox-bd', theme.color('--ui-input-bd')),
          backgroundColor: disabled
            ? theme.color('--mantine-color-disabled')
            : checked
              ? accent
              : theme.color('--ui-input-bg'),
        },
        webStyle({ cursor: disabled ? 'not-allowed' : 'pointer' }),
      ]}
    >
      {checked ? (
        <CheckIcon color={disabled ? theme.color('--mantine-color-disabled-color') : theme.color('--mantine-color-white')} />
      ) : null}
    </Pressable>
  );

  // A checkbox with no visible label is just the box (a row's select box).
  if (label === undefined) {
    return (
      <View {...webHookProps(webHook)} style={[boxOnly, marginStyle(theme, margins), style]}>
        {boxElement}
      </View>
    );
  }

  return (
    <View {...webHookProps(webHook)} style={[rootRow, marginStyle(theme, margins), style]}>
      <Pressable
        tabIndex={-1}
        role="none"
        onPress={() => {
          toggle();
          box.current?.focus?.();
        }}
        style={[rowBase, webStyle({ cursor: disabled ? 'not-allowed' : 'pointer' })]}
      >
        {boxElement}
        <View style={[labelBase, { paddingLeft: theme.length('--mantine-spacing-sm') }]}>
          <NativeText
            id={labelId}
            style={[
              labelText,
              {
                fontSize: theme.length(`--mantine-font-size-${size}`),
                lineHeight: theme.rem(LABEL_LINE[size]),
                color: disabled ? theme.color('--mantine-color-disabled-color') : theme.inheritedColor,
              } as TextStyle,
            ]}
          >
            {label}
          </NativeText>
        </View>
      </Pressable>
    </View>
  );
}

const rootRow: ViewStyle = { width: '100%' };
const rowBase: ViewStyle = { flexDirection: 'row', alignItems: 'stretch', width: '100%' };
const boxOnly = webStyle({ display: 'inline-flex' });
const boxBase: ViewStyle = { alignItems: 'center', justifyContent: 'center', flexGrow: 0, flexShrink: 0 };
const labelBase: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 };
const labelText = webStyle({ display: 'block', fontFamily: 'inherit', whiteSpace: 'normal', WebkitTapHighlightColor: 'transparent' });
