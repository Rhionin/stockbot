// ADR-004 parity gate for the React Native shared UI on the web. The dev-only
// page shared-ui-parity.html renders each Mantine usage the shared primitives
// replace next to its replacement, under the real theme. For every pair this
// compares the text runs (position, size, font, color), the painted boxes
// (position, size, fill, border, radius), and the pixels, in both schemes.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { PNG } from 'pngjs'

interface TextRun {
  text: string
  x: number
  y: number
  width: number
  height: number
  color: string
  fontSize: string
  fontWeight: string
  fontFamily: string
  lineHeight: string
  letterSpacing: string
  textTransform: string
}

interface PaintedBox {
  x: number
  y: number
  width: number
  height: number
  background: string
  border: string
  radius: string
}

interface SideReport {
  width: number
  height: number
  runs: TextRun[]
  boxes: PaintedBox[]
}

const PX = 0.75

async function sideReport(side: Locator): Promise<SideReport> {
  return side.evaluate((container) => {
    const origin = container.getBoundingClientRect()
    const round = (value: number) => Math.round(value * 100) / 100
    const runs: TextRun[] = []
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? ''
      if (text === '' || !node.parentElement) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const rect = range.getBoundingClientRect()
      const style = getComputedStyle(node.parentElement)
      runs.push({
        text,
        x: round(rect.x - origin.x),
        y: round(rect.y - origin.y),
        width: round(rect.width),
        height: round(rect.height),
        color: style.color,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        fontFamily: style.fontFamily,
        lineHeight: style.lineHeight,
        letterSpacing: style.letterSpacing,
        textTransform: style.textTransform,
      })
    }
    const boxes: PaintedBox[] = []
    const paint = (style: CSSStyleDeclaration, x: number, y: number, width: number, height: number) => {
      const filled = style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent'
      const bordered = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none'
        && style.borderTopColor !== 'rgba(0, 0, 0, 0)'
      if ((!filled && !bordered) || width === 0 || height === 0 || style.opacity === '0') return
      boxes.push({
        x: round(x - origin.x),
        y: round(y - origin.y),
        width: round(width),
        height: round(height),
        background: filled ? style.backgroundColor : 'none',
        border: bordered ? `${style.borderTopWidth} ${style.borderTopColor} ${style.borderLeftColor}` : 'none',
        radius: style.borderTopLeftRadius,
      })
    }
    // Mantine paints some parts (the loader ring, a loading button's glaze)
    // with ::before/::after; the shared components use real views.
    const pseudo = (element: Element, which: '::before' | '::after', rect: DOMRect, host: CSSStyleDeclaration) => {
      const style = getComputedStyle(element, which)
      if (style.content === 'none' || style.content === 'normal' || style.display === 'none') return
      const borderLeft = parseFloat(host.borderLeftWidth)
      const borderTop = parseFloat(host.borderTopWidth)
      const absolute = style.position === 'absolute'
      const x = rect.x + borderLeft + (absolute ? parseFloat(style.left) : parseFloat(host.paddingLeft))
      const y = rect.y + borderTop + (absolute ? parseFloat(style.top) : parseFloat(host.paddingTop))
      paint(style, x, y, parseFloat(style.width), parseFloat(style.height))
    }
    for (const element of container.querySelectorAll('*')) {
      const style = getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      paint(style, rect.x, rect.y, rect.width, rect.height)
      pseudo(element, '::before', rect, style)
      pseudo(element, '::after', rect, style)
    }
    const first = container.firstElementChild?.getBoundingClientRect()
    return { width: round(first?.width ?? 0), height: round(first?.height ?? 0), runs, boxes }
  })
}

function expectClose(actual: number, expected: number, label: string) {
  expect.soft(Math.abs(actual - expected), `${label}: shared ${actual} vs Mantine ${expected}`).toBeLessThanOrEqual(PX)
}

function compareReports(name: string, mantine: SideReport, shared: SideReport) {
  expectClose(shared.width, mantine.width, `${name} width`)
  expectClose(shared.height, mantine.height, `${name} height`)
  expect.soft(shared.runs.map((run) => run.text), `${name} text`).toEqual(mantine.runs.map((run) => run.text))
  mantine.runs.forEach((expected, index) => {
    const actual = shared.runs[index]
    const label = `${name} "${expected.text}"`
    for (const key of ['color', 'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing', 'textTransform'] as const) {
      expect.soft(actual?.[key], `${label} ${key}`).toBe(expected[key])
    }
    if (actual) for (const key of ['x', 'y', 'width', 'height'] as const) expectClose(actual[key], expected[key], `${label} ${key}`)
  })
  expect.soft(shared.boxes.length, `${name} painted boxes ${JSON.stringify(shared.boxes)} vs ${JSON.stringify(mantine.boxes)}`).toBe(mantine.boxes.length)
  mantine.boxes.forEach((expected, index) => {
    const actual = shared.boxes[index]
    const label = `${name} box ${index}`
    if (!actual) return
    expect.soft(sameColor(actual.background), `${label} background`).toBe(sameColor(expected.background))
    expect.soft(actual.border, `${label} border`).toBe(expected.border)
    expect.soft(actual.radius, `${label} radius`).toBe(expected.radius)
    for (const key of ['x', 'y', 'width', 'height'] as const) expectClose(actual[key], expected[key], `${label} ${key}`)
  })
}

async function differingPixelShare(page: Page, section: Locator): Promise<number> {
  const shot = async (side: 'mantine' | 'shared') => PNG.sync.read(await section.locator(`[data-parity-side="${side}"]`).screenshot({ animations: 'disabled' }))
  const [left, right] = [await shot('mantine'), await shot('shared')]
  expect(right.width).toBe(left.width)
  expect(right.height).toBe(left.height)
  let differing = 0
  for (let index = 0; index < left.data.length; index += 4) {
    const delta = Math.max(
      Math.abs(left.data[index] - right.data[index]),
      Math.abs(left.data[index + 1] - right.data[index + 1]),
      Math.abs(left.data[index + 2] - right.data[index + 2]),
    )
    if (delta > 24) differing += 1
  }
  void page
  return differing / (left.width * left.height)
}

for (const scheme of ['light', 'dark'] as const) {
  test(`shared primitives match Mantine in the ${scheme} scheme`, async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 900 })
    await page.goto(`/shared-ui-parity.html?scheme=${scheme}`)
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', scheme)
    // Measure spinners and transitions at rest.
    await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' })
    const sections = page.locator('[data-parity-case]')
    await expect(sections.first()).toBeVisible()
    const count = await sections.count()
    expect(count).toBeGreaterThan(30)
    for (let index = 0; index < count; index += 1) {
      const section = sections.nth(index)
      const name = `${scheme} ${await section.getAttribute('data-parity-case')}`
      await section.scrollIntoViewIfNeeded()
      // Popovers re-place on the scroll event, which lands a frame after the scroll.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const mantine = await sideReport(section.locator('[data-parity-side="mantine"]'))
      const shared = await sideReport(section.locator('[data-parity-side="shared"]'))
      compareReports(name, mantine, shared)
      if (await section.getAttribute('data-skip-pixels') === null) {
        const tolerance = Number(await section.getAttribute('data-pixel-tolerance') ?? 0.002)
        expect.soft(await differingPixelShare(page, section), `${name} differing pixels`).toBeLessThanOrEqual(tolerance)
      }
    }
  })
}

for (const scheme of ['light', 'dark'] as const) {
  test(`shared buttons hover and show the keyboard focus ring like Mantine in the ${scheme} scheme`, async ({ page }) => {
    await page.goto(`/shared-ui-parity.html?scheme=${scheme}`)
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', scheme)
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' })
    const ring = (button: Locator) => button.evaluate((element) => {
      const style = getComputedStyle(element)
      if (style.outlineStyle === 'none') return 'none'
      return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.outlineOffset}`
    })
    const background = (button: Locator) => button.evaluate((element) => getComputedStyle(element).backgroundColor)
    for (const name of ['button-filled-primary-sm', 'button-light-red-sm', 'button-default-primary-sm', 'button-subtle-primary-sm']) {
      const section = page.locator(`[data-parity-case="${name}"]`)
      const mantine = section.locator('[data-parity-side="mantine"] button')
      const shared = section.locator('[data-parity-side="shared"] button')

      await mantine.hover()
      const mantineHover = await background(mantine)
      await shared.hover()
      expect(await background(shared), `${name} hover`).toBe(mantineHover)

      // Mouse focus shows no ring on either.
      await mantine.click()
      const mantineMouseRing = await ring(mantine)
      await shared.click()
      expect(await ring(shared), `${name} mouse focus`).toBe(mantineMouseRing)

      // Keyboard focus shows the app's ring on both.
      await mantine.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      await expect(mantine).toBeFocused()
      const mantineKeyboardRing = await ring(mantine)
      expect(mantineKeyboardRing).toMatch(/^solid 2px/)
      await shared.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      await expect(shared).toBeFocused()
      expect(await ring(shared), `${name} keyboard focus`).toBe(mantineKeyboardRing)
    }
  })
}

/** `color-mix` serializes as `color(srgb …)`; read it as the rgba() Mantine's literal gives. */
const sameColor = (value: string) =>
  value.replace(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+) \/ ([\d.]+)\)/, (_, r, g, b, a) =>
    `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`)

test('shared buttons activate from the keyboard', async ({ page }) => {
  await page.goto('/shared-ui-parity.html?scheme=light')
  const shared = page.locator('[data-parity-case="button-filled-primary-sm"] [data-parity-side="shared"] button')
  await shared.evaluate((element) => {
    element.addEventListener('click', () => element.setAttribute('data-clicked', String(Number(element.getAttribute('data-clicked') ?? 0) + 1)))
  })
  await shared.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  await expect(shared).toHaveAttribute('data-clicked', '2')
  const disabled = page.locator('[data-parity-case="button-disabled"] [data-parity-side="shared"] button')
  await expect(disabled).toBeDisabled()
})

// The border a field paints: its own, or the bordered box around it (Mantine's PasswordInput).
const fieldBorderColor = (field: Locator) => field.evaluate((input) => {
  for (let el: Element | null = input; el; el = el.parentElement) {
    const style = getComputedStyle(el)
    if (parseFloat(style.borderTopWidth) > 0 && style.borderTopColor !== 'rgba(0, 0, 0, 0)') return style.borderTopColor
  }
  return ''
})

for (const scheme of ['light', 'dark'] as const) {
  test(`shared inputs take the focus and error borders Mantine does in the ${scheme} scheme`, async ({ page }) => {
    await page.goto(`/shared-ui-parity.html?scheme=${scheme}`)
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', scheme)
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' })
    let textFocused = ''
    for (const name of ['textinput-label-sm', 'passwordinput-sm', 'textinput-description-error']) {
      const section = page.locator(`[data-parity-case="${name}"]`)
      const mantine = section.locator('[data-parity-side="mantine"] input').first()
      const shared = section.locator('[data-parity-side="shared"] input').first()
      const idle = await fieldBorderColor(mantine)
      expect(await fieldBorderColor(shared), `${name} idle border`).toBe(idle)
      await shared.focus()
      const sharedFocused = await fieldBorderColor(shared)
      if (name.includes('error')) {
        // index.css's dark-scheme focus rule outranks Mantine's error border, so a focused
        // Mantine field with an error shows teal there (no shipped page has one). The shared
        // field keeps the error color while focused.
        expect(sharedFocused, `${name} stays the error color when focused`).toBe(idle)
      } else if (name.startsWith('password')) {
        // Mantine's password box never got the app's dark-scheme focus border; the shared one
        // focuses like every other field.
        expect(sharedFocused, `${name} focuses like a text field`).toBe(textFocused)
      } else {
        await mantine.focus()
        textFocused = sharedFocused
        expect(sharedFocused, `${name} focused border`).toBe(await fieldBorderColor(mantine))
        expect(sharedFocused, `${name} focus changes the border`).not.toBe(idle)
      }
      // Moving focus away returns the field to its idle border.
      await page.locator('body').click({ position: { x: 1, y: 1 } })
      expect(await fieldBorderColor(shared), `${name} blurred border`).toBe(idle)
    }
  })

  test(`shared radios show the keyboard focus ring Mantine does in the ${scheme} scheme`, async ({ page }) => {
    await page.goto(`/shared-ui-parity.html?scheme=${scheme}`)
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', scheme)
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' })
    const section = page.locator('[data-parity-case="radiogroup"]')
    const mantine = section.locator('[data-parity-side="mantine"] input[type="radio"]').first()
    const shared = section.locator('[data-parity-side="shared"] [role="radio"]').first()
    const ring = (radio: Locator) => radio.evaluate((element) => {
      const style = getComputedStyle(element)
      return style.outlineStyle === 'none' ? 'none' : `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.outlineOffset}`
    })
    for (const radio of [mantine, shared]) {
      await radio.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      await expect(radio).toBeFocused()
    }
    await mantine.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    const expected = await ring(mantine)
    expect(expected).toMatch(/^solid 2px/)
    await shared.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    expect(await ring(shared)).toBe(expected)
  })
}
