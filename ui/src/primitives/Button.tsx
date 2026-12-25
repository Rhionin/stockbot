import { useCallback, useContext, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Platform, Pressable, Text as NativeText, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { focusRingProps, useDomAttributes, useDomEvent, useTheme, webProps, webStyle } from '../theme';
import { FormContext } from './Form';
import { useFocusHandle, type FocusHandle } from './focusHandle';
import type { SizeKey, ThemeColor } from '../theme/themeVars';
import { Loader } from './Loader';
import { useAppNavigate } from './navigation';
import { useNarrow } from './useNarrow';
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
  /**
   * Inert and announced busy (`aria-busy`), but drawn as enabled and with its
   * label in place: for a button that shows its own progress in its label.
   */
  busy?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  /**
   * Submits the enclosing Form. On the web this is `type="submit"`, so the
   * browser validates and submits; on native it calls the form's onSubmit.
   */
  submit?: boolean;
  /**
   * An in-app path: the button is a link (`<a href>` on the web) that moves
   * through the app's NavigationProvider; a modified click is left to the browser.
   */
  to?: string;
  leftSection?: ReactNode;
  rightSection?: ReactNode;
  id?: string;
  testID?: string;
  /** Web-only CSS hook (`data-ui`); see webHookProps. */
  webHook?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-expanded'?: boolean;
  'aria-controls'?: string;
  'aria-pressed'?: boolean;
  'aria-busy'?: boolean;
  /** Takes focus when an enclosing Modal or Drawer opens (web: `data-autofocus`). */
  autoFocus?: boolean;
  /** Focus the button from code. */
  ref?: Ref<FocusHandle>;
  style?: StyleProp<ViewStyle>;
}

/**
 * Mantine's Button: a native button element on the web, a Pressable on Android.
 * A surface can recolor its buttons from CSS: select `[data-ui-variant='light']`
 * and set `--ui-button-color` and `--ui-button-bg`.
 */
export function Button({
  children,
  onPress,
  variant = 'filled',
  color,
  size = 'sm',
  loading = false,
  busy = false,
  disabled = false,
  fullWidth = false,
  submit = false,
  to,
  leftSection,
  rightSection,
  id,
  testID,
  webHook,
  style,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-expanded': ariaExpanded,
  'aria-controls': ariaControls,
  'aria-pressed': ariaPressed,
  'aria-busy': ariaBusy,
  autoFocus,
  ref,
  ...margins
}: ButtonProps) {
  const theme = useTheme();
  const [hovered, setHovered] = useState(false);
  const colors = variantColors(theme, variant, color);
  const inert = disabled || loading || busy;
  // A busy button keeps keyboard focus (a disabled one drops it to the page),
  // so on the web it is only aria-disabled; presses are refused in `press`.
  // A busy submit stays disabled so Enter can't submit the form again.
  const domDisabled = disabled || loading || (busy && submit);
  // A phone-width window raises every button to the 44px touch target; desktop keeps the compact size.
  const narrow = useNarrow();
  const height = narrow ? Math.max(theme.rem(HEIGHT[size]), theme.px(44)) : theme.rem(HEIGHT[size]);
  const paddingX = theme.rem(PADDING_X[size]);
  const sectionPadding = theme.rem(PADDING_X[size] / 1.5);
  const fontSize = theme.length(`--stock-font-size-${size.replace('compact-', '') as SizeKey}`);
  const muted = disabled && !loading && !busy;

  // react-native-web hands Pressable's `disabled` to its press handler in a
  // passive effect, so a click right after a button re-enables (a retry after
  // a failed request) can land while the handler still thinks it is disabled.
  // On the web the handler stays stable and reads the latest state, and the
  // DOM `disabled` attribute is set in the same commit. Native keeps Pressable's.
  const web = Platform.OS === 'web';
  const form = useContext(FormContext);
  const host = useRef<ComponentRef<typeof View>>(null);
  useFocusHandle(ref, host);
  const navigate = useAppNavigate();
  const link = to !== undefined;
  const latest = useRef({ inert, onPress, submit, form, to, navigate });
  useLayoutEffect(() => {
    latest.current = { inert, onPress, submit, form, to, navigate };
    if (web && host.current && !link) (host.current as unknown as HTMLButtonElement).disabled = domDisabled;
  });
  useDomAttributes(host, { type: link ? undefined : submit ? 'submit' : 'button', 'aria-disabled': (link && inert) || (inert && !domDisabled) ? 'true' : undefined });
  const press = useCallback(() => {
    const current = latest.current;
    if (current.inert) return;
    current.onPress?.();
    // The browser submits a form from a type="submit" click; native has no form to do it.
    if (current.submit && !web) current.form?.submit();
    // The web link navigates from its click handler, where it can see modifier keys.
    if (current.to !== undefined && !web) current.navigate?.(current.to);
  }, [web]);
  // Pressable supplies its own onClick, so the link listens on the element itself.
  useDomEvent(host, 'click', (event) => {
    if (to === undefined) return;
    const click = event as MouseEvent;
    if (inert) {
      click.preventDefault();
      return;
    }
    if (!navigate || click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
    click.preventDefault();
    navigate(to);
  });
  const ink = muted ? theme.color('--stock-color-disabled-color') : theme.override('--ui-button-color', colors.color);
  const labelInk = {
    color: ink,
    fontSize,
    fontWeight: theme.override('--ui-button-fw', String(theme.number('--stock-font-weight-medium'))) as TextStyle['fontWeight'],
  };

  return (
    <Pressable
      role={link ? 'link' : 'button'}
      id={id}
      testID={testID}
      ref={host}
      disabled={web ? false : inert}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      {...webProps(link ? { href: to } : {})}
      {...webProps({
        'aria-describedby': ariaDescribedBy,
        'aria-controls': ariaControls,
        'aria-pressed': ariaPressed,
        'aria-busy': ariaBusy ?? (busy || undefined),
      })}
      {...focusRingProps({ ui: webHook, uiVariant: variant, loading: loading ? '' : undefined, busy: busy ? '' : undefined, disabled: muted ? '' : undefined, autofocus: autoFocus ? '' : undefined })}
      onPress={press}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        buttonBase,
        {
          height,
          minWidth: narrow ? theme.px(44) : undefined,
          paddingLeft: leftSection ? sectionPadding : paddingX,
          paddingRight: rightSection ? sectionPadding : paddingX,
          borderRadius: theme.length('--stock-radius-default'),
          borderWidth: theme.rem(1),
          borderStyle: 'solid',
          borderColor: muted ? 'transparent' : theme.override('--ui-button-bd', colors.border),
          backgroundColor: muted
            ? theme.color('--stock-color-disabled')
            : !inert && (hovered || pressed) ? theme.override('--ui-button-hover', colors.hover) : theme.override('--ui-button-bg', colors.background),
          alignSelf: fullWidth ? 'stretch' : undefined,
          transform: !inert && pressed ? [{ translateY: theme.rem(1) }] : undefined,
        },
        fullWidth ? fullWidthWeb : null,
        webStyle({ cursor: busy ? 'progress' : inert ? 'not-allowed' : 'pointer', color: ink }),
        marginStyle(theme, margins),
        style,
      ]}
    >
      {loading ? (
        <>
          <View aria-hidden {...webProps({ dataSet: { uiVeil: '' } })} style={[veil, { borderRadius: theme.length('--stock-radius-default'), backgroundColor: theme.color('--ui-button-loading-veil') }]} />
          <View aria-hidden style={loaderSlot}>
            <Loader size={HEIGHT[size] / 1.8} ink={colors.color} />
          </View>
        </>
      ) : null}
      <View style={[inner, loading ? hiddenInner : null]}>
        {leftSection ? <View style={[section, { marginRight: theme.length('--stock-spacing-xs') }]}>{leftSection}</View> : null}
        {isTextLabel(children) ? (
          <NativeText {...labelHook} style={[labelBase, labelInk]}>{children}</NativeText>
        ) : (
          // Composed content (a spinner, a label pair): the label box without a text
          // node. The web inherits the label font; native children set their own.
          <View {...labelHook} style={[labelBox, webStyle({ color: ink, fontSize: fontSize, fontWeight: labelInk.fontWeight as string })]}>{children}</View>
        )}
        {rightSection ? <View style={[section, { marginLeft: theme.length('--stock-spacing-xs') }]}>{rightSection}</View> : null}
      </View>
    </Pressable>
  );
}

// `Confirm {count}` arrives as ['Confirm ', 3]. It is still one label; in a
// View its parts would be bare text nodes, which react-native-web warns about
// and native refuses to render.
function isTextLabel(children: ReactNode): boolean {
  const isText = (child: ReactNode) => typeof child === 'string' || typeof child === 'number';
  return isText(children) || (Array.isArray(children) && children.length > 0 && children.every(isText));
}

// `data-ui-label`: lets a page wrap or measure the label without a class.
const labelHook = webProps({ dataSet: { uiLabel: '' } });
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
const labelBox = [
  { flexDirection: 'row', alignItems: 'center', height: '100%', overflow: 'hidden' } as ViewStyle,
  webStyle({ whiteSpace: 'nowrap', lineHeight: '1', fontFamily: 'inherit' }),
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
