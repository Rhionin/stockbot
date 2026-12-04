import { View, type ViewStyle } from 'react-native';
import { useTheme, webStyle } from '../theme';
import { ActionIcon } from './ActionIcon';
import type { MenuTargetProps } from './menuTypes';

export interface BurgerProps extends Partial<MenuTargetProps> {
  /** Draws the three lines as an X (the menu it opens is open). */
  opened: boolean;
  'aria-label': string;
  /** Web-only CSS and test hook (`data-ui`). */
  webHook?: string;
}

// Mantine's sm burger: 18px lines, a sixth of the size apart from the middle.
const SIZE = 18;
const GAP = SIZE / 3;

/** Mantine's Burger: three lines that turn into an X while its menu is open. */
export function Burger({ opened, 'aria-label': ariaLabel, webHook, ref, onPress, ...aria }: BurgerProps) {
  const theme = useTheme();
  const line = (shift: number, turn: number, hidden = false) => (
    <View
      style={[
        lineBase,
        {
          height: theme.rem(1.5),
          marginTop: theme.rem(-0.75),
          backgroundColor: theme.color('--mantine-color-text'),
          opacity: hidden ? 0 : 1,
          transform: [{ translateY: theme.rem(shift) }, { rotate: `${String(turn)}deg` }],
        },
        lineInk,
      ]}
    />
  );
  return (
    <ActionIcon ref={ref} variant="transparent" aria-label={ariaLabel} onPress={onPress} webHook={webHook} {...aria}>
      <View aria-hidden style={{ width: theme.rem(SIZE), height: theme.rem(SIZE) }}>
        {line(opened ? 0 : -GAP, opened ? 45 : 0)}
        {line(0, 0, opened)}
        {line(opened ? 0 : GAP, opened ? -45 : 0)}
      </View>
    </ActionIcon>
  );
}

const lineBase: ViewStyle = { position: 'absolute', left: 0, right: 0, top: '50%', borderRadius: 1 };
// The lines paint in the button's color on the web, so a page can recolor them.
const lineInk = webStyle({ backgroundColor: 'currentColor', transitionProperty: 'transform, opacity', transitionDuration: '300ms' });
