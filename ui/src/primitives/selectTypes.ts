import type { StyleProp, ViewStyle } from 'react-native';
import type { SizeKey } from '../theme/themeVars';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  /** Options, as `{ value, label }` or plain strings that are both. */
  data: ReadonlyArray<SelectOption | string>;
  /** The chosen value; `null` shows the placeholder. */
  value: string | null;
  onChange: (value: string | null) => void;
  label?: string;
  description?: string;
  error?: string;
  placeholder?: string;
  /** Lets the person pick the placeholder again to clear the choice. */
  allowDeselect?: boolean;
  required?: boolean;
  disabled?: boolean;
  size?: SizeKey;
  /** Raises the field to a literal 44px touch target. */
  touch?: boolean;
  'aria-label'?: string;
  /** Web only: the hover title (a long household name, cut off in a narrow field). */
  title?: string;
  id?: string;
  testID?: string;
  /** Web-only CSS and test hook on the root (`data-ui`). */
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

export function normalizeOptions(data: SelectProps['data']): SelectOption[] {
  return data.map((option) => (typeof option === 'string' ? { value: option, label: option } : option));
}
