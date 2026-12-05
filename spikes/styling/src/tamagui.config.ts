import { createTamagui, createTokens } from '@tamagui/core'
import { createFont } from '@tamagui/core'
import { dark, light } from '../tokens'

const font = createFont({ family: 'system-ui', size: { 1: 14 }, lineHeight: { 1: 20 }, weight: { 1: '600' }, letterSpacing: { 1: 0 } })
const tokens = createTokens({
  size: { 0: 0, 1: 8, 2: 16, 3: 36 }, space: { 0: 0, 1: 8, 2: 16 }, radius: { 0: 0, 1: 4 }, zIndex: { 0: 0 },
  color: { green: light.bg, greenDark: dark.bg },
})
export default createTamagui({
  tokens, fonts: { body: font }, defaultFont: 'body',
  themes: {
    light: { background: light.surface, color: light.ink, btn: light.bg, btnPressed: light.bgPressed, btnText: light.text },
    dark: { background: dark.surface, color: dark.ink, btn: dark.bg, btnPressed: dark.bgPressed, btnText: dark.text },
  },
  settings: { disableSSR: true },
})
