import { useState } from 'react';
import { Pressable } from 'react-native';
import { useTheme, webProps } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { inputHeight, TextInput, type TextInputProps } from './TextInput';
import { useNarrow } from './useNarrow';
import { VisibilityIcon } from './VisibilityIcon';

// Mantine's --psi-button-size-* and --psi-icon-size-* in design pixels.
const BUTTON: Record<SizeKey, number> = { xs: 22, sm: 26, md: 28, lg: 32, xl: 40 };
const ICON: Record<SizeKey, number> = { xs: 16, sm: 20, md: 22, lg: 24, xl: 28 };

export interface PasswordInputProps extends Omit<TextInputProps, 'secureTextEntry' | 'rightSection' | 'rightSectionWidth' | 'type'> {
  /** Shows the value as text. Leave it out to let the toggle keep its own state. */
  visible?: boolean;
  onVisibilityChange?: (visible: boolean) => void;
  /** The toggle's accessible name (default "Toggle password visibility"), such as Show or Hide. */
  toggleLabel?: string;
}

/** Mantine's PasswordInput: a text input with a show/hide toggle at its right end. */
export function PasswordInput({ size = 'sm', touch: touchProp, disabled, autoComplete = 'off', autoCapitalize = 'none', autoCorrect = false, spellCheck = false, visible: visibleProp, onVisibilityChange, toggleLabel = 'Toggle password visibility', ...rest }: PasswordInputProps) {
  const theme = useTheme();
  const narrow = useNarrow();
  const touch = touchProp ?? narrow;
  const [ownVisible, setOwnVisible] = useState(false);
  const visible = visibleProp ?? ownVisible;
  const [hovered, setHovered] = useState(false);
  const len = touch ? theme.px : theme.rem;
  const button = touch ? 44 : BUTTON[size];
  const sectionWidth = inputHeight(size) - 2;

  return (
    <TextInput
      {...rest}
      inputWebHook="password-field"
      size={size}
      touch={touch}
      disabled={disabled}
      autoComplete={autoComplete}
      autoCapitalize={autoCapitalize}
      autoCorrect={autoCorrect}
      spellCheck={spellCheck}
      secureTextEntry={!visible}
      rightSectionWidth={touch ? 44 : sectionWidth}
      rightSection={disabled ? null : (
        <Pressable
          role="button"
          aria-label={toggleLabel}
          aria-pressed={visible}
          onPress={() => {
            setOwnVisible(!visible);
            onVisibilityChange?.(!visible);
          }}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          // Keep focus in the field while the toggle is pressed, as Mantine does.
          {...webProps({ onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault() })}
          style={({ pressed }) => ({
            width: len(button),
            height: len(button),
            minWidth: len(button),
            minHeight: len(button),
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: theme.rem(1),
            borderStyle: 'solid',
            borderColor: 'transparent',
            borderRadius: theme.length('--stock-radius-default'),
            backgroundColor: pressed || hovered ? theme.color('--stock-color-gray-light-hover') : 'transparent',
          })}
        >
          <VisibilityIcon reveal={visible} size={theme.rem(ICON[size])} color={theme.color('--stock-color-gray-light-color')} />
        </Pressable>
      )}
    />
  );
}
