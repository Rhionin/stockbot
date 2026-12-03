// Native theme access. The web twin is theme.web.ts.
import { createContext, useContext, type RefObject } from 'react';
import { useColorScheme } from 'react-native';
import { NATIVE_THEME } from './nativeTheme.generated';
import type { ColorVar, LengthVar, NumberVar } from './themeVars';

export type ColorScheme = 'light' | 'dark';

export interface Theme {
  scheme: ColorScheme;
  color(name: ColorVar): string;
  length(name: LengthVar): number;
  number(name: NumberVar): number;
  /** Mantine's rem(px): a pixel value from the design scaled like the web's rem units. */
  rem(px: number): number;
  /**
   * A color a surface's stylesheet may override by setting the CSS variable `name`;
   * `fallback` applies otherwise. Native has no stylesheets, so it is the fallback.
   */
  override(name: string, fallback: string): string;
  /** A literal pixel length that does not scale with the root font size (Mantine's own `44px` overrides). */
  px(px: number): number;
  /** Line height for a font size; web keeps the unitless multiplier. */
  lineHeight(multiplier: NumberVar, fontSize: number): number;
  /** A theme length times a factor (Mantine's calc(var(--x) / 2)). */
  lengthTimes(name: LengthVar, factor: number): number;
  /** A theme length minus design pixels (Mantine's calc(var(--x) - rem(px))). */
  lengthMinus(name: LengthVar, px: number): number;
  /** A literal unitless line height: kept unitless on the web, multiplied on native. */
  multiple(lineHeight: number, fontSize: number): number;
  /** Text color a nested Text takes when it sets none (CSS inheritance on the web). */
  inheritedColor: string | undefined;
}

/** A host shell can pin the scheme (for example from a saved preference). */
export const ColorSchemeContext = createContext<ColorScheme | null>(null);

const InheritedColorContext = createContext<ColorVar | null>(null);
export const InheritedColorProvider = InheritedColorContext.Provider;

function buildTheme(scheme: ColorScheme, inherited: ColorVar | null): Theme {
  const values = NATIVE_THEME[scheme];
  return {
    scheme,
    color: (name) => values.colors[name],
    length: (name) => values.lengths[name],
    number: (name) => values.numbers[name],
    rem: (px) => (px / 16) * NATIVE_THEME.remPx,
    px: (px) => px,
    override: (_name, fallback) => fallback,
    lineHeight: (multiplier, fontSize) => values.numbers[multiplier] * fontSize,
    multiple: (lineHeight, fontSize) => lineHeight * fontSize,
    lengthTimes: (name, factor) => values.lengths[name] * factor,
    lengthMinus: (name, px) => values.lengths[name] - (px / 16) * NATIVE_THEME.remPx,
    inheritedColor: values.colors[inherited ?? '--mantine-color-text'],
  };
}

export function useTheme(): Theme {
  const pinned = useContext(ColorSchemeContext);
  const system = useColorScheme();
  const inherited = useContext(InheritedColorContext);
  const scheme: ColorScheme = pinned ?? (system === 'dark' ? 'dark' : 'light');
  return buildTheme(scheme, inherited);
}

/** Web-only CSS has no native meaning; native gets the fallback. */
export function webOr<T>(_css: string, native: T): T {
  return native;
}

/**
 * Marks a focusable element for the app's keyboard focus ring and adds any
 * other data attributes it needs on the web. Native focus is the platform's.
 */
export function focusRingProps(_dataSet: Record<string, string | undefined> = {}): object {
  return {};
}

/** CSS that only means something in a browser (display, cursor, white-space…). Native drops it. */
export function webStyle(_style: Record<string, string | number>): object {
  return {};
}

/** DOM-only props (ARIA attributes React Native has no prop for, data attributes). Native drops them. */
export function webProps(_props: Record<string, unknown>): object {
  return {};
}

/**
 * A web-only styling hook: space-separated tokens rendered as `data-ui` so app
 * CSS with no native meaning yet (media queries, list context, flash
 * animations) can target a shared component, as a class name did. Native drops it.
 */
export function webHookProps(_hook: string | undefined): object {
  return {};
}

/**
 * Sets DOM attributes React Native has no prop for (`name`, `required`, `for`,
 * `type`). `true` sets an empty attribute; `false` or `undefined` removes it.
 * Native has no DOM, so this does nothing.
 */
export function useDomAttributes(_ref: RefObject<unknown>, _attrs: Record<string, string | boolean | undefined>): void {}

/** Listens for a DOM event React Native has no prop for (a form's `submit`, a group's `keydown`). Native: nothing. */
export function useDomEvent(_ref: RefObject<unknown>, _type: string, _handler: (event: Event) => void): void {}
