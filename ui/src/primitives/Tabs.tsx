import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Pressable, Text as NativeText, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useNarrow } from './useNarrow';
import { focusRingProps, useDomEvent, useTheme, webHookProps, webProps, webStyle } from '../theme';
import type { ThemeColor } from '../theme/themeVars';

export interface TabItem {
  value: string;
  label: string;
  /** Beside the label (a count badge). */
  rightSection?: ReactNode;
}

export interface TabsProps {
  data: ReadonlyArray<TabItem>;
  /** An empty string selects no tab, for a choice that is not known yet. */
  value: string;
  onChange: (value: string) => void;
  /** The active tab's underline; defaults to the primary color. */
  color?: ThemeColor;
  /** Tabs share the row evenly. */
  grow?: boolean;
  'aria-label'?: string;
  testID?: string;
  /** Web-only CSS hook on the tab list (`data-ui`); each tab carries `tab` and `data-active` when chosen. */
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Mantine's default (underline) Tabs as a tab bar: a `tablist` of `tab`s with one
 * tab stop, where the arrow keys, Home and End move and choose. The app has no tab
 * panels, so the parent renders what the choice shows. A surface can recolor the
 * active tab from CSS with `--ui-tab-active-color`, `--ui-tab-active-bg` and
 * `--ui-tab-active-bd`.
 */
export function Tabs({ data, value, onChange, color, grow = false, 'aria-label': ariaLabel, testID, webHook, style }: TabsProps) {
  const theme = useTheme();
  const narrow = useNarrow();
  const host = useRef<ComponentRef<typeof View>>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const current = data.some((tab) => tab.value === value) ? value : value === '' ? undefined : data[0]?.value;
  const fontSize = theme.length('--stock-font-size-sm');
  const regular = String(theme.number('--stock-font-weight-regular'));
  const accent = theme.color(color ? `--stock-color-${color}-filled` : '--stock-primary-color-filled');

  useDomEvent(host, 'keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    const index = data.findIndex((tab) => tab.value === current);
    if (index < 0) return;
    let target: number;
    if (key === 'ArrowRight') target = (index + 1) % data.length;
    else if (key === 'ArrowLeft') target = (index - 1 + data.length) % data.length;
    else if (key === 'Home') target = 0;
    else if (key === 'End') target = data.length - 1;
    else return;
    const next = data[target];
    if (next === undefined) return;
    event.preventDefault();
    const list = host.current as unknown as HTMLElement | null;
    list?.querySelector<HTMLElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus();
    if (next.value !== current) onChange(next.value);
  });

  return (
    <View
      ref={host}
      role="tablist"
      testID={testID}
      aria-label={ariaLabel}
      {...webHookProps(webHook)}
      style={[listBase, style]}
    >
      {/* The line under the bar, painted first so the active tab's underline covers it. */}
      <View
        aria-hidden
        pointerEvents="none"
        style={[listLine, { height: theme.rem(2), borderColor: theme.color('--ui-tabs-border') }]}
      />
      {data.map((tab) => {
        const active = tab.value === current;
        return (
          <Pressable
            key={tab.value}
            role="tab"
            aria-selected={active}
            onPress={() => {
              if (!active) onChange(tab.value);
            }}
            onHoverIn={() => setHovered(tab.value)}
            onHoverOut={() => setHovered((last) => (last === tab.value ? null : last))}
            {...webProps({ tabIndex: active || (current === undefined && tab === data[0]) ? 0 : -1 })}
            {...focusRingProps({ ui: 'tab', value: tab.value, active: active ? '' : undefined })}
            style={[
              tabBase,
              {
                minHeight: narrow ? theme.px(44) : undefined,
                flexGrow: grow ? 1 : 0,
                flexBasis: grow ? 0 : 'auto',
                paddingVertical: theme.length('--stock-spacing-xs'),
                paddingHorizontal: theme.length('--stock-spacing-md'),
                borderBottomWidth: theme.rem(2),
                borderStyle: 'solid',
                borderTopLeftRadius: theme.length('--stock-radius-default'),
                borderTopRightRadius: theme.length('--stock-radius-default'),
                borderBottomColor: active ? theme.override('--ui-tab-active-bd', accent) : 'transparent',
                backgroundColor: active
                  ? theme.override('--ui-tab-active-bg', 'transparent')
                  : hovered === tab.value ? theme.color('--ui-tabs-hover') : 'transparent',
              },
              webStyle({ cursor: active ? 'default' : 'pointer' }),
            ]}
          >
            <NativeText
              numberOfLines={1}
              style={[
                labelBase,
                {
                  fontSize,
                  lineHeight: fontSize,
                  fontWeight: (active ? theme.override('--ui-tab-active-weight', regular) : regular) as TextStyle['fontWeight'],
                  color: active ? theme.override('--ui-tab-active-color', theme.color('--stock-color-text')) : theme.color('--stock-color-text'),
                },
              ]}
            >
              {tab.label}
            </NativeText>
            {tab.rightSection ? <View style={{ marginLeft: theme.length('--stock-spacing-xs'), flexShrink: 0 }}>{tab.rightSection}</View> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const listBase: ViewStyle = { flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'stretch' };
const tabBase = [{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' } as ViewStyle, webStyle({ minWidth: 'auto', transition: 'background-color 150ms ease' })];
const labelBase = [{ textAlign: 'center' } as TextStyle, webStyle({ fontFamily: 'inherit', userSelect: 'none' })];
const listLine: ViewStyle = { position: 'absolute', left: 0, right: 0, bottom: 0, borderWidth: 1, borderStyle: 'solid' };
