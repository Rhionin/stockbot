import { useState } from 'react';
import { Pressable } from 'react-native';
import { useTheme, webProps } from '../theme';
import type { SizeKey } from '../theme/themeVars';
import { inputHeight, TextInput, type TextInputProps } from './TextInput';
import { VisibilityIcon } from './VisibilityIcon';

// Mantine's --psi-button-size-* and --psi-icon-size-* in design pixels.
const BUTTON: Record<SizeKey, number> = { xs: 22, sm: 26, md: 28, lg: 32, xl: 40 };
const ICON: Record<SizeKey, number> = { xs: 16, sm: 20, md: 22, lg: 24, xl: 28 };

export type PasswordInputProps = Omit<TextInputProps, 'secureTextEntry' | 'rightSection' | 'rightSectionWidth' | 'type'> & {
  /** Overrides the toggle button's size, in design pixels (ActionIcon's own default is 28). */
  toggleSize?: number;
};

/** Mantine's PasswordInput: a text input with a show/hide toggle at its right end. */
export function PasswordInput({ size = 'sm', touch, disabled, autoComplete = 'off', toggleSize, ...rest }: PasswordInputProps) {
  const theme = useTheme();
  const [visible, setVisible] = useState(false);
  const [hovered, setHovered] = useState(false);
  const len = touch ? theme.px : theme.rem;
  const button = touch ? 44 : (toggleSize ?? BUTTON[size]);
  const sectionWidth = inputHeight(size) - 2;

  return (
    <TextInput
      {...rest}
      inputWebHook="password-field"
      // Mantine's password box never got index.css's dark-scheme focus border; keep that.
      focusBorder="primary"
      size={size}
      touch={touch}
      disabled={disabled}
      autoComplete={autoComplete}
      secureTextEntry={!visible}
      rightSectionWidth={touch ? 44 : sectionWidth}
      rightSection={disabled ? null : (
        <Pressable
          role="button"
          aria-label="Toggle password visibility"
          aria-pressed={visible}
          tabIndex={-1}
          onPress={() => setVisible((current) => !current)}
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
            borderRadius: theme.length('--mantine-radius-default'),
            backgroundColor: pressed || hovered ? theme.color('--mantine-color-gray-light-hover') : 'transparent',
          })}
        >
          <VisibilityIcon reveal={visible} size={theme.rem(ICON[size]) as unknown as number} color={theme.color('--mantine-color-gray-light-color')} />
        </Pressable>
      )}
    />
  );
}
