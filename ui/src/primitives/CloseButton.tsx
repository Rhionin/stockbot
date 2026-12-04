import type { StyleProp, ViewStyle } from 'react-native';
import type { SizeKey } from '../theme/themeVars';
import { ActionIcon } from './ActionIcon';
import { CloseIcon } from './CloseIcon';

export interface CloseButtonProps {
  onPress?: () => void;
  /** Defaults to "Close". */
  'aria-label'?: string;
  size?: SizeKey | number;
  disabled?: boolean;
  testID?: string;
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

/** Mantine's CloseButton: a subtle gray icon button with an X. */
export function CloseButton({ onPress, 'aria-label': ariaLabel = 'Close', size = 'md', disabled, testID, webHook, style }: CloseButtonProps) {
  return (
    <ActionIcon
      aria-label={ariaLabel}
      onPress={onPress}
      variant="subtle"
      color="gray"
      size={size}
      disabled={disabled}
      testID={testID}
      webHook={webHook}
      style={style}
    >
      <CloseIcon />
    </ActionIcon>
  );
}
