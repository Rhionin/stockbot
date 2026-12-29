import { expect, test, type Locator, type Page } from '@playwright/test'

// Deliberately separate from shared/contrast.ts, so a wrong gamma there cannot also satisfy this check.
function ratioOf(foreground: string, background: string) {
  const parse = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number)
  const luminance = (channels: number[]) => {
    const linear = (unit: number) => (unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4)
    const [red, green, blue] = channels.map((channel) => linear(channel / 255))
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }
  const [lighter, darker] = [luminance(parse(foreground)), luminance(parse(background))].sort((a, b) => b - a)
  return (lighter + 0.05) / (darker + 0.05)
}

async function fieldColors(input: Locator) {
  return input.evaluate((el) => {
    const style = getComputedStyle(el)
    const placeholder = getComputedStyle(el, '::placeholder')
    const themePlaceholder = (from: Element) => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--stock-color-placeholder)'
      from.parentElement!.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    }
    let surface = el.parentElement
    while (surface && getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement
    return {
      border: style.borderTopColor,
      fill: style.backgroundColor,
      placeholder: el.getAttribute('placeholder') ? placeholder.color : themePlaceholder(el),
      surface: surface ? getComputedStyle(surface).backgroundColor : style.backgroundColor,
    }
  })
}

test.use({ viewport: { width: 390, height: 844 } })

// No page outside .bin-page shows a placeholder without scan or credential state, so those
// pages are checked against the placeholder color the theme hands every field.
const pages = [
  { path: '/inventory', field: page => page.getByPlaceholder('Search products or groups') },
  { path: '/household', field: page => page.getByRole('textbox', { name: 'Household name' }).first() },
] satisfies { path: string; field: (page: Page) => Locator }[]

for (const scheme of ['light', 'dark'] as const) {
  for (const { path, field } of pages) {
    test(`${scheme} ${path}: placeholder and resting border keep their contrast`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(path)
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', scheme)
      const input = field(page)
      await expect(input).toBeVisible()
      const colors = await fieldColors(input)
      expect(ratioOf(colors.placeholder, colors.fill)).toBeGreaterThanOrEqual(4.5)
      expect(ratioOf(colors.border, colors.surface)).toBeGreaterThanOrEqual(3)
      expect(ratioOf(colors.border, colors.fill)).toBeGreaterThanOrEqual(3)
    })
  }
}
