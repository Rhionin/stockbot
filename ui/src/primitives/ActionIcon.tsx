import { useCallback, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Platform, Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { focusRingProps, useDomAttributes, useTheme, webProps, webStyle } from '../theme';
import type { SizeKey, ThemeColor } from '../theme/themeVars';
import { useNarrow } from './useNarrow';
import { variantColors, type Variant } from './variantColors';

// Mantine's --ai-size-* in design pixels.
const SIZE: Record<SizeKey, number> = { xs: 18, sm: 22, md: 28, lg: 34, xl: 44 };

export interface ActionIconProps {
  /** The icon. It paints in `currentColor` on the web. */
  children?: ReactNode;
  /** Required: an icon has no text to name the button. */
  'aria-label': string;
  onPress?: () => void;
  variant?: Variant;
  color?: ThemeColor;
  /** A Mantine size key, or a literal design-pixel square (44 for a touch target). */
  size?: SizeKey | number;
  disabled?: boolean;
  'aria-haspopup'?: 'menu' | 'dialog';
  'aria-expanded'?: boolean;
  'aria-controls'?: string;
  /** Web only: keeps a press from reaching a parent's pointer handler (a row's long-press). */
  stopPointerDown?: boolean;
  id?: string;
  testID?: string;
  /** Web-only CSS and test hook (`data-ui`). A surface recolors it with `--ui-action-icon-color`. */
  webHook?: string;
  style?: StyleProp<ViewStyle>;
  ref?: Ref<ComponentRef<typeof Pressable>>;
}

/** Mantine's ActionIcon: a square, icon-only button. */
export function ActionIcon({
  children,
  'aria-label': ariaLabel,
  onPress,
  variant = 'filled',
  color,
  size = 'md',
  disabled = false,
  'aria-haspopup': ariaHasPopup,
  'aria-expanded': ariaExpanded,
  'aria-controls': ariaControls,
  stopPointerDown,
  id,
  testID,
  webHook,
  style,
  ref,
}: ActionIconProps) {
  const theme = useTheme();
  const [hovered, setHovered] = useState(false);
  const colors = variantColors(theme, variant, color);
  const host = useRef<ComponentRef<typeof Pressable>>(null);
  const latest = useRef({ onPress, disabled });
  useLayoutEffect(() => {
    latest.current = { onPress, disabled };
  });
  const press = useCallback(() => {
    if (!latest.current.disabled) latest.current.onPress?.();
  }, []);
  useDomAttributes(host, { type: 'button', disabled: disabled || undefined, 'aria-haspopup': ariaHasPopup });
  const setRef = useCallback((node: ComponentRef<typeof Pressable> | null) => {
    host.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) (ref as { current: unknown }).current = node;
  }, [ref]);
  const narrow = useNarrow();
  const designSize = typeof size === 'number' ? size : SIZE[size];
  const box = narrow && designSize < 44 ? theme.px(44) : typeof size === 'number' ? theme.px(size) : theme.rem(SIZE[size]);
  const ink = disabled ? theme.color('--stock-color-disabled-color') : theme.override('--ui-action-icon-color', colors.color);
  return (
    <Pressable
      ref={setRef}
      role="button"
      id={id}
      testID={testID}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      onPress={press}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      {...webProps({
        'aria-controls': ariaControls,
        ...(stopPointerDown ? { onPointerDown: (event: { stopPropagation: () => void }) => event.stopPropagation() } : {}),
      })}
      {...focusRingProps({ ui: webHook, uiVariant: variant })}
      style={({ pressed }) => [
        base,
        {
          width: box,
          height: box,
          minWidth: box,
          minHeight: box,
          borderRadius: theme.length('--stock-radius-default'),
          borderWidth: theme.rem(1),
          borderStyle: 'solid',
          borderColor: disabled ? 'transparent' : colors.border,
          backgroundColor: disabled
            ? theme.color('--stock-color-disabled')
            : hovered || pressed ? colors.hover : theme.override('--ui-action-icon-bg', colors.background),
          transform: !disabled && pressed && Platform.OS === 'web' ? [{ translateY: theme.rem(1) }] : undefined,
        },
        webStyle({ color: ink, cursor: disabled ? 'not-allowed' : 'pointer' }),
        style,
      ]}
    >
      <View style={centered}>{children}</View>
    </Pressable>
  );
}

const base = [
  { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flexGrow: 0, flexShrink: 0 } as ViewStyle,
  webStyle({ display: 'inline-flex', padding: 0, font: 'inherit', userSelect: 'none', WebkitTapHighlightColor: 'transparent' }),
];
const centered: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
