import { useId, useState, type CSSProperties } from 'react';
import { View } from 'react-native';
import { useTheme, webHookProps, webStyle } from '../theme';
import { FieldLabel, FieldMessage, inputHeight } from './TextInput';
import { normalizeOptions, type SelectProps } from './selectTypes';

export type { SelectOption, SelectProps } from './selectTypes';

const PLACEHOLDER_VALUE = '';

/**
 * A single choice from a list, in the app's field style. The web renders the
 * browser's own `<select>`, so the list is the platform picker (the system sheet
 * on a phone) and keyboard and screen reader support come with it.
 */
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
  title,
  id,
  testID,
  webHook,
  style,
}: SelectProps) {
  const theme = useTheme();
  const generated = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const selectId = id ?? `ui-select-${generated}`;
  const labelId = `${selectId}-label`;
  const descriptionId = `${selectId}-description`;
  const errorId = `${selectId}-error`;
  const [focused, setFocused] = useState(false);
  const options = normalizeOptions(data);
  const chosen = value !== null && options.some((option) => option.value === value) ? value : null;
  const showPlaceholder = chosen === null || allowDeselect;
  const hasError = error !== undefined && error !== '';
  const height = inputHeight(size);
  const describedBy = [description ? descriptionId : '', hasError ? errorId : ''].filter(Boolean).join(' ') || undefined;

  const selectStyle = {
    display: 'block',
    width: '100%',
    boxSizing: 'border-box',
    height: theme.rem(height),
    minHeight: touch ? theme.px(44) : theme.rem(height),
    paddingLeft: theme.rem(height / 3),
    paddingRight: theme.rem(height),
    border: `${theme.rem(1)} solid ${
      hasError ? theme.color('--mantine-color-error') : focused ? theme.color('--ui-input-bd-focus') : theme.color('--ui-input-bd')
    }`,
    borderRadius: theme.length('--mantine-radius-default'),
    backgroundColor: disabled ? theme.color('--mantine-color-disabled') : theme.color('--ui-input-bg'),
    color: disabled
      ? theme.color('--mantine-color-disabled-color')
      : chosen === null
        ? theme.color('--mantine-color-placeholder')
        : theme.color('--mantine-color-text'),
    fontFamily: 'var(--mantine-font-family)',
    fontSize: theme.length(`--mantine-font-size-${size}`),
    lineHeight: 'normal',
    textOverflow: 'ellipsis',
    appearance: 'none',
    WebkitAppearance: 'none',
    outline: 'none',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.6 : 1,
    WebkitTapHighlightColor: 'transparent',
  } as unknown as CSSProperties;
  // Options take the text color: a placeholder-gray select must not gray its list.
  const optionStyle = { color: theme.color('--mantine-color-text'), backgroundColor: theme.color('--ui-input-bg') } as CSSProperties;

  return (
    <View {...webHookProps(['select', webHook].filter(Boolean).join(' '))} style={[rootBase, style]}>
      {label ? (
        <FieldLabel id={labelId} htmlFor={selectId} size={size} required={required} theme={theme}>{label}</FieldLabel>
      ) : null}
      {description ? <FieldMessage id={descriptionId} tone="description" size={size} theme={theme}>{description}</FieldMessage> : null}
      <div
        style={{
          position: 'relative',
          marginTop: description ? theme.lengthTimes('--mantine-spacing-xs', 0.5) : 0,
          marginBottom: hasError ? theme.lengthTimes('--mantine-spacing-xs', 0.5) : 0,
        } as unknown as CSSProperties}
      >
        <select
          id={selectId}
          data-testid={testID}
          data-ui="select-input"
          value={chosen ?? PLACEHOLDER_VALUE}
          onChange={(event) => {
            const next = event.currentTarget.value;
            onChange(next === PLACEHOLDER_VALUE ? null : next);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          disabled={disabled}
          required={required}
          title={title}
          aria-label={ariaLabel}
          aria-invalid={hasError || undefined}
          aria-describedby={describedBy}
          style={selectStyle}
        >
          {showPlaceholder ? (
            <option value={PLACEHOLDER_VALUE} disabled={!allowDeselect} hidden={!allowDeselect} style={optionStyle}>
              {placeholder ?? ''}
            </option>
          ) : null}
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled} style={optionStyle}>
              {option.label}
            </option>
          ))}
        </select>
        <svg
          aria-hidden
          viewBox="0 0 15 15"
          style={{
            position: 'absolute',
            top: '50%',
            right: theme.rem(height / 3),
            width: theme.rem(size === 'xs' ? 12 : 15),
            height: theme.rem(size === 'xs' ? 12 : 15),
            transform: 'translateY(-50%)',
            pointerEvents: 'none',
            color: theme.color('--mantine-color-dimmed'),
          } as unknown as CSSProperties}
        >
          <path
            d="M4.93179 5.43179C4.75605 5.60753 4.75605 5.89245 4.93179 6.06819C5.10753 6.24392 5.39245 6.24392 5.56819 6.06819L7.49999 4.13638L9.43179 6.06819C9.60753 6.24392 9.89245 6.24392 10.0682 6.06819C10.2439 5.89245 10.2439 5.60753 10.0682 5.43179L7.81819 3.18179C7.73379 3.0974 7.61933 3.04999 7.49999 3.04999C7.38064 3.04999 7.26618 3.0974 7.18179 3.18179L4.93179 5.43179ZM10.0682 9.56819C10.2439 9.39245 10.2439 9.10753 10.0682 8.93179C9.89245 8.75606 9.60753 8.75606 9.43179 8.93179L7.49999 10.8636L5.56819 8.93179C5.39245 8.75606 5.10753 8.75606 4.93179 8.93179C4.75605 9.10753 4.75605 9.39245 4.93179 9.56819L7.18179 11.8182C7.35753 11.9939 7.64245 11.9939 7.81819 11.8182L10.0682 9.56819Z"
            fill="currentColor"
            fillRule="evenodd"
            clipRule="evenodd"
          />
        </svg>
      </div>
      {hasError ? <FieldMessage id={errorId} tone="error" size={size} theme={theme}>{error}</FieldMessage> : null}
    </View>
  );
}

const rootBase = webStyle({ display: 'block', lineHeight: 'var(--mantine-line-height)' });
