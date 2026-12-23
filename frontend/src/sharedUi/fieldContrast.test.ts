// Placeholders (WCAG 1.4.3, 4.5:1) and resting field borders (1.4.11, 3:1) read from the
// real theme files, including the .bin-page overrides in groups.css.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@stockbot/shared/contrast';
import { SCHEME_VARS } from '@stockbot/ui/theme/themeVars';

type Scheme = 'light' | 'dark';

const strip = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const themeCss = strip('../ui/src/theme/theme.css');
const groupsCss = strip('src/components/groups/groups.css');

const palette = new Map<string, string>()
for (const [, name, value] of themeCss.matchAll(/--stock-color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)) {
  if (!palette.has(name!)) palette.set(name!, value!)
}

function schemeBlock(scheme: Scheme): string {
  const start = themeCss.indexOf(`:root[data-color-scheme='${scheme}']`)
  expect(start).toBeGreaterThan(-1)
  return themeCss.slice(start, themeCss.indexOf('\n}', start))
}

const full = (hex: string) => (hex.length === 4 ? `#${hex.slice(1).replace(/./g, '$&$&')}` : hex)

function resolve(value: string, scheme: Scheme, scope: string): string {
  const hex = value.trim().match(/^#[0-9a-fA-F]{3,6}$/)
  if (hex) return full(hex[0])
  const ref = value.trim().match(/^var\(--([a-z0-9-]+)\)$/)
  if (!ref) throw new Error(`Cannot resolve ${value}`)
  const name = ref[1]!
  const own = scope.match(new RegExp(`--${name}:\\s*([^;]+);`))
  if (own) return resolve(own[1]!, scheme, scope)
  const fromScheme = schemeBlock(scheme).match(new RegExp(`--${name}:\\s*([^;]+);`))
  if (fromScheme) return resolve(fromScheme[1]!, scheme, scope)
  const swatch = palette.get(name.replace('stock-color-', ''))
  if (!swatch) throw new Error(`Unknown token ${name}`)
  return full(swatch)
}

function binScope(scheme: Scheme): string {
  const light = groupsCss.slice(0, groupsCss.indexOf(":where([data-color-scheme='dark'])"))
  const dark = groupsCss.slice(groupsCss.indexOf(":where([data-color-scheme='dark'])"))
  const block = (scheme === 'dark' ? dark : light).match(/\{([^}]*)\}/)![1]!
  return block
}

const surfaces: Record<Scheme, Record<string, string>> = {
  light: { page: '#ffffff', field: '#ffffff', well: '#f1f3f5' },
  dark: { page: '#242424', field: '#2e2e2e', well: '#2e2e2e' },
}

describe.each<Scheme>(['light', 'dark'])('%s theme fields', (scheme) => {
  const placeholder = resolve('var(--stock-color-placeholder)', scheme, '')
  const border = resolve(SCHEME_VARS['--ui-input-bd'][scheme], scheme, '')
  const fieldBackground = resolve(SCHEME_VARS['--ui-input-bg'][scheme], scheme, '')

  it('keeps the well surface the one history.css and tripBuyPicker.css use', () => {
    expect(resolve('var(--bin-well)', scheme, binScope(scheme))).toBe(surfaces[scheme]['well'])
  })

  it('keeps the field fill the surface this test assumes', () => {
    expect(fieldBackground).toBe(surfaces[scheme]['field'])
  })

  it('placeholder reaches 4.5:1 on the field fill', () => {
    expect(contrastRatio(placeholder, fieldBackground)).toBeGreaterThanOrEqual(4.5)
  })

  it.each(Object.entries(surfaces[scheme]))('resting border reaches 3:1 on the %s', (_name, surface) => {
    expect(contrastRatio(border, surface)).toBeGreaterThanOrEqual(3)
  })

  it('the bin-page override of placeholder and border also passes', () => {
    const scope = binScope(scheme)
    const bin = resolve('var(--bin-muted)', scheme, scope)
    const line = resolve('var(--bin-line)', scheme, scope)
    const well = resolve('var(--bin-well)', scheme, scope)
    expect(contrastRatio(bin, fieldBackground)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(bin, well)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(line, fieldBackground)).toBeGreaterThanOrEqual(3)
  })
})
