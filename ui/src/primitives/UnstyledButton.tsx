import { useCallback, useLayoutEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Pressable, type StyleProp, type ViewStyle } from 'react-native';
import { focusRingProps, useDomAttributes, webProps, webStyle } from '../theme';

export interface UnstyledButtonProps {
  children?: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-pressed'?: boolean;
  'aria-current'?: 'page' | 'true';
  id?: string;
  testID?: string;
  /** Web-only CSS and test hook (`data-ui`). */
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Mantine's UnstyledButton: a real button with no look of its own, for a row or card
 * that is pressable as a whole. The surface's own styles (or `webHook` CSS) paint it.
 */
export function UnstyledButton({
  children,
  onPress,
  disabled = false,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-pressed': ariaPressed,
  'aria-current': ariaCurrent,
  id,
  testID,
  webHook,
  style,
}: UnstyledButtonProps) {
  const host = useRef<ComponentRef<typeof Pressable>>(null);
  // react-native-web hands a Pressable its press config in a passive effect, so a press
  // right after a state change can see stale props. Read the latest from a ref instead.
  const latest = useRef({ onPress, disabled });
  useLayoutEffect(() => {
    latest.current = { onPress, disabled };
  });
  const press = useCallback(() => {
    if (!latest.current.disabled) latest.current.onPress?.();
  }, []);
  useDomAttributes(host, { type: 'button', disabled: disabled || undefined });
  return (
    <Pressable
      ref={host}
      role="button"
      id={id}
      testID={testID}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      onPress={press}
      {...webProps({ 'aria-describedby': ariaDescribedBy, 'aria-current': ariaCurrent })}
      {...focusRingProps({ ui: webHook })}
      style={[base, webStyle({ cursor: disabled ? 'default' : 'pointer' }), style]}
    >
      {children}
    </Pressable>
  );
}

// Only what a View lacks: the element is a div, so it has no button chrome to reset,
// and leaving color and background unset lets a surface's CSS (hover, ink) paint it.
const base = webStyle({
  textAlign: 'left',
  WebkitTapHighlightColor: 'transparent',
});
