import { useState, type ReactNode } from 'react';
import { Pressable, Text as NativeText, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { focusRingProps, useTheme, webProps, webStyle } from '../theme';
import type { SizeKey, ThemeColor } from '../theme/themeVars';
import { Loader } from './Loader';
import { marginStyle, type MarginProps } from './spacing';
import { variantColors, type Variant } from './variantColors';

export type ButtonSize = SizeKey | `compact-${SizeKey}`;

// Mantine's --button-height-* and --button-padding-x-* in design pixels.
const HEIGHT: Record<ButtonSize, number> = {
  xs: 30, sm: 36, md: 42, lg: 50, xl: 60,
  'compact-xs': 22, 'compact-sm': 26, 'compact-md': 30, 'compact-lg': 34, 'compact-xl': 40,
};
const PADDING_X: Record<ButtonSize, number> = {
  xs: 14, sm: 18, md: 22, lg: 26, xl: 32,
  'compact-xs': 7, 'compact-sm': 8, 'compact-md': 10, 'compact-lg': 12, 'compact-xl': 14,
};

export interface ButtonProps extends MarginProps {
  children?: ReactNode;
  onPress?: () => void;
  variant?: Variant;
  color?: ThemeColor;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  leftSection?: ReactNode;
  rightSection?: ReactNode;
  id?: string;
  testID?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-expanded'?: boolean;
  'aria-controls'?: string;
  'aria-pressed'?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Mantine's Button: a native button element on the web, a Pressable on Android. */
export function Button({
  children,
  onPress,
  variant = 'filled',
  color,
  size = 'sm',
  loading = false,
  disabled = false,
  fullWidth = false,
  leftSection,
  rightSection,
  id,
  testID,
  style,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-expanded': ariaExpanded,
  'aria-controls': ariaControls,
  'aria-pressed': ariaPressed,
  ...margins
}: ButtonProps) {
  const theme = useTheme();
  const [hovered, setHovered] = useState(false);
  const colors = variantColors(theme, variant, color);
  const inert = disabled || loading;
  const height = theme.rem(HEIGHT[size]);
  const paddingX = theme.rem(PADDING_X[size]);
  const sectionPadding = theme.rem(PADDING_X[size] / 1.5);
  const fontSize = theme.length(`--mantine-font-size-${size.replace('compact-', '') as SizeKey}`);
  const muted = disabled && !loading;
  const ink = muted ? theme.color('--mantine-color-disabled-color') : colors.color;

  return (
    <Pressable
      role="button"
      id={id}
      testID={testID}
      disabled={inert}
      aria-disabled={inert}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      {...webProps({
        'aria-describedby': ariaDescribedBy,
        'aria-controls': ariaControls,
        'aria-pressed': ariaPressed,
      })}
      {...focusRingProps({ loading: loading ? '' : undefined, disabled: muted ? '' : undefined })}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        buttonBase,
        {
          height,
          paddingLeft: leftSection ? sectionPadding : paddingX,
          paddingRight: rightSection ? sectionPadding : paddingX,
          borderRadius: theme.length('--mantine-radius-default'),
          borderWidth: theme.rem(1),
          borderStyle: 'solid',
          borderColor: muted ? 'transparent' : colors.border,
          backgroundColor: muted
            ? theme.color('--mantine-color-disabled')
            : !inert && (hovered || pressed) ? colors.hover : colors.background,
          alignSelf: fullWidth ? 'stretch' : undefined,
          transform: !inert && pressed ? [{ translateY: theme.rem(1) }] : undefined,
        },
        fullWidth ? fullWidthWeb : null,
        webStyle({ cursor: inert ? 'not-allowed' : 'pointer' }),
        marginStyle(theme, margins),
        style,
      ]}
    >
      {loading ? (
        <>
          <View aria-hidden {...webProps({ dataSet: { uiVeil: '' } })} style={[veil, { borderRadius: theme.length('--mantine-radius-default'), backgroundColor: theme.color('--ui-button-loading-veil') }]} />
          <View aria-hidden style={loaderSlot}>
            <Loader size={HEIGHT[size] / 1.8} ink={colors.color} />
          </View>
        </>
      ) : null}
      <View style={[inner, loading ? hiddenInner : null]}>
        {leftSection ? <View style={[section, { marginRight: theme.length('--mantine-spacing-xs') }]}>{leftSection}</View> : null}
        <NativeText
          style={[
            labelBase,
            {
              color: ink,
              fontSize,
              fontWeight: String(theme.number('--mantine-font-weight-medium')) as TextStyle['fontWeight'],
            },
          ]}
        >
          {children}
        </NativeText>
        {rightSection ? <View style={[section, { marginLeft: theme.length('--mantine-spacing-xs') }]}>{rightSection}</View> : null}
      </View>
    </Pressable>
  );
}

const buttonBase = [
  { overflow: 'hidden', position: 'relative', justifyContent: 'center' } as ViewStyle,
  webStyle({
    display: 'inline-block',
    userSelect: 'none',
    textAlign: 'center',
    verticalAlign: 'middle',
    font: 'inherit',
    WebkitTapHighlightColor: 'transparent',
  }),
];
const fullWidthWeb = webStyle({ display: 'block', width: '100%' });
const inner: ViewStyle = { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: '100%', overflow: 'visible' };
const hiddenInner = { opacity: 0, transform: [{ translateY: '100%' }] } as unknown as ViewStyle;
const section: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
const loaderSlot: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' };
// Mantine's ::before glaze over a loading button.
const veil = [
  { position: 'absolute', top: -1, right: -1, bottom: -1, left: -1 } as ViewStyle,
  webStyle({ pointerEvents: 'none', filter: 'blur(12px)' }),
];
const labelBase = [
  { lineHeight: undefined, textAlign: 'center' } as TextStyle,
  webStyle({
    display: 'flex',
    alignItems: 'center',
    height: '100%',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    lineHeight: '1',
    fontFamily: 'inherit',
    textBoxTrim: 'trim-both',
    textBoxEdge: 'cap alphabetic',
  }),
];
