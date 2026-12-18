// Web theme access: every value is the web app's own CSS custom property, so a
// shared component paints with whatever theme.css resolves for the active scheme.
// Native twin: theme.ts.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { SCHEME_VARS, type ColorVar, type LengthVar, type NumberVar } from './themeVars';

export type ColorScheme = 'light' | 'dark';

export interface Theme {
  scheme: ColorScheme;
  color(name: ColorVar): string;
  length(name: LengthVar): number;
  number(name: NumberVar): number;
  rem(px: number): number;
  /**
   * A color a surface's stylesheet may override by setting the CSS variable `name`;
   * `fallback` applies otherwise. Native has no stylesheets, so it is the fallback.
   */
  override(name: string, fallback: string): string;
  /** A literal pixel length that does not scale with the root font size (Mantine's own `44px` overrides). */
  px(px: number): number;
  lineHeight(multiplier: NumberVar, fontSize: number): number;
  /** A theme length times a factor (Mantine's calc(var(--x) / 2)). */
  lengthTimes(name: LengthVar, factor: number): number;
  /** A theme length minus design pixels (Mantine's calc(var(--x) - rem(px))). */
  lengthMinus(name: LengthVar, px: number): number;
  /** A literal unitless line height: kept unitless on the web, multiplied on native. */
  multiple(lineHeight: number, fontSize: number): number;
  inheritedColor: string | undefined;
}

export const ColorSchemeContext = createContext<ColorScheme | null>(null);

const InheritedColorContext = createContext<ColorVar | null>(null);
export const InheritedColorProvider = InheritedColorContext.Provider;

// React Native style types want numbers for lengths. On the web a CSS string
// is what react-native-web passes through, so lengths are typed as numbers
// here and carry CSS text at runtime.
const css = (text: string) => text as unknown as number;
const cssVar = (name: string) => `var(${name})`;

const UI_STYLE_ID = 'stockbot-ui-theme';

export const UI_FOCUS_ATTRIBUTE = 'data-ui-focus';

function themeStyleSheet(): string {
  const scheme = (key: 'light' | 'dark') =>
    Object.entries(SCHEME_VARS).map(([name, values]) => `${name}: ${values[key]};`).join(' ');
  return [
    `:root, :root[data-color-scheme='light'] { ${scheme('light')} }`,
    `:root[data-color-scheme='dark'] { ${scheme('dark')} }`,
    // Mantine's .mantine-focus-auto with the app's ring color (index.css).
    `[${UI_FOCUS_ATTRIBUTE}]:focus { outline: none; }`,
    `[${UI_FOCUS_ATTRIBUTE}]:focus-visible { outline: 2px solid var(--stock-focus-ring); outline-offset: calc(0.125rem * var(--stock-scale)); }`,
    `@keyframes ui-loader-spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`,
    `@keyframes ui-skeleton-fade { 0%, 100% { opacity: 0.4; } 50% { opacity: 1; } }`,
    `@media (prefers-reduced-motion: reduce) { [data-ui~='skeleton'] { animation: none !important; } }`,
    // Mantine's row borders: under every row but the last in the body.
    `[data-ui~='search-field-input']::-webkit-search-cancel-button { -webkit-appearance: none; appearance: none; }`,
    `[data-ui~='table'] tr { border-bottom: 1px solid var(--ui-table-border); }`,
    `[data-ui~='table'] > tbody > tr:last-child { border-bottom: 0; }`,
  ].join('\n');
}

function installThemeStyles() {
  if (typeof document === 'undefined' || document.getElementById(UI_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = UI_STYLE_ID;
  style.textContent = themeStyleSheet();
  document.head.appendChild(style);
}

installThemeStyles();

const WEB_THEME: Theme = {
  scheme: 'light',
  color: cssVar,
  length: (name) => css(cssVar(name)),
  number: (name) => css(cssVar(name)),
  rem: (px) => css(`calc(${px / 16}rem * var(--stock-scale))`),
  px: (px) => css(`${px}px`),
  override: (name, fallback) => `var(${name}, ${fallback})`,
  lineHeight: (multiplier) => css(cssVar(multiplier)),
  multiple: (lineHeight) => css(String(lineHeight)),
  lengthTimes: (name, factor) => css(`calc(${cssVar(name)} * ${factor})`),
  lengthMinus: (name, px) => css(`calc(${cssVar(name)} - calc(${px / 16}rem * var(--stock-scale)))`),
  // CSS inheritance already carries the parent's color.
  inheritedColor: 'inherit',
};

export function useTheme(): Theme {
  // Kept as a hook so call sites match native, where the scheme is read here.
  useContext(InheritedColorContext);
  return WEB_THEME;
}

export function webOr<T>(webCss: string, _native: T): T {
  return css(webCss) as unknown as T;
}

/** Spread onto a focusable element to get the app's keyboard focus ring (plus any data attributes). */
export function focusRingProps(dataSet: Record<string, string | undefined> = {}): object {
  return { dataSet: { ...dataSet, uiFocus: '' } };
}

export function webStyle(style: Record<string, string | number>): object {
  return style;
}

export function webProps(props: Record<string, unknown>): object {
  return props;
}

export function webHookProps(hook: string | undefined): object {
  return hook ? { dataSet: { ui: hook } } : {};
}

export function useDomAttributes(ref: RefObject<unknown>, attrs: Record<string, string | boolean | undefined>): void {
  useLayoutEffect(() => {
    const node = ref.current as HTMLElement | null;
    if (!node || typeof node.setAttribute !== 'function') return;
    for (const [name, value] of Object.entries(attrs)) {
      if (value === undefined || value === false) node.removeAttribute(name);
      else node.setAttribute(name, value === true ? '' : value);
    }
  });
}

export function useDomEvent(ref: RefObject<unknown>, type: string, handler: (event: Event) => void): void {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    const node = ref.current as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;
    const listener = (event: Event) => latest.current(event);
    node.addEventListener(type, listener);
    return () => node.removeEventListener(type, listener);
  }, [ref, type]);
}
