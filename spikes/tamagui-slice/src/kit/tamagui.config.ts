// Tamagui configuration, generated from the app's own nativeTheme values so the
// colors and sizes stay defined in one place.
import { NATIVE_THEME } from '@stockbot/ui/theme/nativeTheme'
import { createFont, createTamagui, createTokens } from 'tamagui'
import { animations } from './animations'

export type Scheme = 'light' | 'dark'
export type Size = 'xs' | 'sm' | 'md' | 'lg' | 'xl'
const SIZES: Size[] = ['xs', 'sm', 'md', 'lg', 'xl']

const camel = (name: string) => name.replace(/^--stock-/, '').replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase())

function themeFor(scheme: Scheme) {
  return Object.fromEntries(Object.entries(NATIVE_THEME[scheme].colors).map(([name, value]) => [camel(name), value]))
}

const lengths = NATIVE_THEME.light.lengths
const sized = (prefix: string) => Object.fromEntries(SIZES.map((key, index) => [key, lengths[`--stock-${prefix}-${key}` as keyof typeof lengths]]).concat([['0', 0]])) as Record<string, number>

const font = createFont({
  family: 'System',
  size: Object.fromEntries(SIZES.map((key) => [key, lengths[`--stock-font-size-${key}` as keyof typeof lengths]])),
  lineHeight: Object.fromEntries(SIZES.map((key) => [key, Math.round(lengths[`--stock-font-size-${key}` as keyof typeof lengths] * 1.4)])),
  weight: { 4: '400', 6: '600' },
  letterSpacing: { 4: 0 },
})

const tokens = createTokens({
  size: sized('spacing'),
  space: { ...sized('spacing'), '-xs': -lengths['--stock-spacing-xs'] } as Record<string, number>,
  radius: { ...sized('radius'), full: 999 },
  zIndex: { 0: 0, 1: 100, 2: 200 },
  color: {},
})

export default createTamagui({
  tokens,
  fonts: { body: font, heading: font },
  themes: { light: themeFor('light'), dark: themeFor('dark') },
  animations,
  defaultFont: 'body',
  settings: { disableSSR: true },
})

