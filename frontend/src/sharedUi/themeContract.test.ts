// The theme is two committed files: ui/src/theme/theme.css (every --stock-*
// variable for both color schemes, read by the web) and
// ui/src/theme/nativeTheme.ts (the same names resolved to numbers and colors for
// native). Edit them by hand. This suite locks the accessibility contrast, the
// brand scales, and that the two files agree.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, flatten, parseHex } from '@stockbot/shared/contrast';
import { amberScale, tealScale } from '@stockbot/shared/brandTokens';
import { nth } from '@stockbot/shared/indexed';
import { FILLED_INK, NATIVE_THEME } from '@stockbot/ui/theme/nativeTheme';
import {
  COLOR_VARS,
  LENGTH_VARS,
  NUMBER_VARS,
  SCHEME_VARS,
  THEME_COLORS,
} from '@stockbot/ui/theme/themeVars';

// index.css sets the root font to 15px, so web rem units are 15 CSS pixels.
const REM_PX = 15;
const LUMINANCE_THRESHOLD = 0.22;
const WHITE = '#ffffff';

type Scheme = 'light' | 'dark';
type Table = Record<string, string>;

const css = readFileSync(join(process.cwd(), '../ui/src/theme/theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

interface Rule {
  selector: string;
  body: string;
}

// Top-level style rules only: at-rules (media queries, keyframes) are skipped.
function topLevelRules(source: string): Rule[] {
  const rules: Rule[] = [];
  let depth = 0;
  let start = 0;
  let open = -1;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') {
      if (depth === 0) open = index;
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        const selector = source.slice(start, open).trim();
        if (!selector.startsWith('@')) rules.push({ selector, body: source.slice(open + 1, index) });
        start = index + 1;
      }
    }
  }
  return rules;
}

function declarations(body: string): [string, string][] {
  return [...body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1] ?? '', (match[2] ?? '').trim()]);
}

function variableTable(scheme: Scheme): Table {
  const table: Table = {};
  const other = scheme === 'light' ? 'dark' : 'light';
  for (const rule of topLevelRules(css)) {
    if (!rule.selector.includes(':root')) continue;
    if (rule.selector.includes(`data-color-scheme="${other}"`) || rule.selector.includes(`data-color-scheme='${other}'`)) continue;
    for (const [name, value] of declarations(rule.body)) table[name] = value;
  }
  for (const [name, values] of Object.entries(SCHEME_VARS)) table[name] = values[scheme];
  return table;
}

function resolve(table: Table, name: string, seen: string[] = []): string {
  if (seen.includes(name)) throw new Error(`Circular theme variable ${name}`);
  const raw = table[name];
  if (raw === undefined) throw new Error(`Theme variable ${name} is not defined`);
  return raw.replace(/var\((--[a-z0-9-]+)\)/g, (_, inner: string) => resolve(table, inner, [...seen, name])).replace(/\s+/g, ' ').trim();
}

function toLength(value: string, name: string): number {
  const calc = /^calc\(([\d.]+)rem \* 1\)$/.exec(value);
  if (calc) return Math.round(Number(calc[1]) * REM_PX * 1000) / 1000;
  const rem = /^([\d.]+)rem$/.exec(value);
  if (rem) return Math.round(Number(rem[1]) * REM_PX * 1000) / 1000;
  const px = /^([\d.]+)px$/.exec(value);
  if (px) return Number(px[1]);
  throw new Error(`Theme length ${name} has an unsupported value: ${value}`);
}

function toNumber(value: string, name: string): number {
  const number = Number(value);
  if (Number.isNaN(number)) throw new Error(`Theme number ${name} has an unsupported value: ${value}`);
  return number;
}

const tables = { light: variableTable('light'), dark: variableTable('dark') };
const color = (scheme: Scheme, name: string) => resolve(tables[scheme], name);
const DARK_PAPER = color('dark', '--stock-color-dark-7');

const relativeLuminance = (hex: string): number => {
  const [red, green, blue] = parseHex(hex);
  const linear = (channel: number) => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

const scale = (scheme: Scheme, name: string) =>
  Array.from({ length: 10 }, (_, step) => color(scheme, `--stock-color-${name}-${String(step)}`));

describe('brand colors', () => {
  it('keeps the locked teal and amber scales and teal-700 for filled primary', () => {
    expect(scale('light', 'teal')).toEqual([...tealScale]);
    expect(scale('light', 'amber')).toEqual([...amberScale]);
    expect(nth(scale('light', 'teal'), 6)).toBe('#0d9488');
    expect(nth(scale('light', 'teal'), 7)).toBe('#0f766e');
    for (const scheme of ['light', 'dark'] as const) {
      expect(color(scheme, '--stock-primary-color-filled')).toBe('#0f766e');
      expect(contrastRatio('#0f766e', WHITE)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('contrast', () => {
  it('keeps dimmed text and light-variant ink at WCAG AA', () => {
    const dimmedLight = color('light', '--stock-color-dimmed');
    const dimmedDark = color('dark', '--stock-color-dimmed');
    expect(dimmedLight).toBe('#495057');
    expect(dimmedDark).toBe('#b8b8b8');
    expect(contrastRatio(dimmedLight, WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dimmedDark, DARK_PAPER)).toBeGreaterThanOrEqual(4.5);
    expect(color('light', '--stock-color-teal-light-color')).toBe('#0f766e');
    expect(color('light', '--stock-color-amber-light-color')).toBe('#b45309');
    expect(color('light', '--stock-color-red-light-color')).toBe('#c92a2a');
  });

  it('pins the under-field error ink at WCAG AA on page backgrounds', () => {
    const lightError = color('light', '--stock-color-error');
    const darkError = color('dark', '--stock-color-error');
    expect(lightError.toLowerCase()).toBe('#dc2626');
    expect(contrastRatio(lightError, WHITE)).toBeGreaterThanOrEqual(4.6);
    expect(darkError.startsWith('#')).toBe(true);
    expect(contrastRatio(darkError, DARK_PAPER)).toBeGreaterThanOrEqual(4.5);
    expect(relativeLuminance(darkError)).toBeLessThanOrEqual(relativeLuminance('#fa5252') + 1e-6);
  });

  it('keeps red ink at #dc2626 or darker on light and readable on dark', () => {
    const redDarkWash = flatten(nth(scale('dark', 'red'), 4), 0.15, DARK_PAPER);
    for (const key of ['light-color', 'text', 'outline'] as const) {
      const lightInk = color('light', `--stock-color-red-${key}`);
      expect(contrastRatio(lightInk, WHITE)).toBeGreaterThanOrEqual(contrastRatio('#dc2626', WHITE));
    }
    for (const key of ['text', 'outline'] as const) {
      const darkInk = color('dark', `--stock-color-red-${key}`);
      expect(darkInk.toLowerCase()).not.toBe('#ff8787');
      expect(contrastRatio(darkInk, DARK_PAPER)).toBeGreaterThanOrEqual(4.6);
      expect(relativeLuminance(darkInk)).toBeLessThanOrEqual(relativeLuminance('#fa5252') + 1e-6);
    }
    expect(contrastRatio(color('dark', '--stock-color-red-light-color'), redDarkWash)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the keyboard focus ring at least 3:1 on both page backgrounds', () => {
    const lightRing = color('light', '--stock-focus-ring');
    const darkRing = color('dark', '--stock-focus-ring');
    expect(contrastRatio(lightRing, WHITE)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(darkRing, DARK_PAPER)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(darkRing, color('dark', '--stock-color-body'))).toBeGreaterThanOrEqual(3);
  });

  it('keeps every color scale readable on its light wash, dark wash, and page background', () => {
    const names = [...new Set(Object.keys(tables.light).flatMap((key) => /^--stock-color-([a-z]+)-text$/.exec(key)?.[1] ?? []))];
    expect(names.length).toBeGreaterThan(10);
    const failures: string[] = [];
    for (const name of names) {
      const light = scale('light', name);
      const dark = scale('dark', name);
      const pairs = [
        ['light wash', color('light', `--stock-color-${name}-light-color`), flatten(nth(light, 6), 0.1, WHITE)],
        ['dark wash', color('dark', `--stock-color-${name}-light-color`), flatten(nth(dark, 4), 0.15, DARK_PAPER)],
        ['light text', color('light', `--stock-color-${name}-text`), WHITE],
        ['light outline', color('light', `--stock-color-${name}-outline`), WHITE],
        ['dark text', color('dark', `--stock-color-${name}-text`), DARK_PAPER],
        ['dark outline', color('dark', `--stock-color-${name}-outline`), DARK_PAPER],
      ] as const;
      for (const [label, ink, background] of pairs) {
        const ratio = contrastRatio(ink, background);
        if (ratio < 4.5) failures.push(`${name} ${label} ${ink} on ${background} is ${ratio.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('native theme', () => {
  const expected = (scheme: Scheme) => ({
    colors: Object.fromEntries(COLOR_VARS.map((name) => [name, color(scheme, name)])),
    lengths: Object.fromEntries(LENGTH_VARS.map((name) => [name, toLength(color(scheme, name), name)])),
    numbers: Object.fromEntries(NUMBER_VARS.map((name) => [name, toNumber(color(scheme, name), name)])),
  });

  it('resolves every shared name to the value theme.css gives the web, in both schemes', () => {
    expect(NATIVE_THEME.remPx).toBe(REM_PX);
    const squash = (values: Record<string, string | number>) => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === 'string' ? value.replace(/\s+/g, ' ').toLowerCase() : value]));
    for (const scheme of ['light', 'dark'] as const) {
      const native = NATIVE_THEME[scheme];
      const web = expected(scheme);
      expect(squash(native.colors)).toEqual(squash(web.colors));
      expect(native.lengths).toEqual(web.lengths);
      expect(native.numbers).toEqual(web.numbers);
    }
  });

  it('picks black ink on a filled color only when its shade is light', () => {
    const ink = Object.fromEntries(THEME_COLORS.map((name) => [
      name,
      relativeLuminance(color('light', `--stock-color-${name}-filled`)) > LUMINANCE_THRESHOLD ? 'black' : 'white',
    ]));
    expect(FILLED_INK).toEqual(ink);
  });
});
