import { expect, test, type Page } from '@playwright/test'
import { install, resetStage, stage } from './householdStageFixtures'

const PAGES = [
  { name: 'Scan Queue', path: '/' },
  { name: 'Inventory', path: '/inventory' },
  { name: 'Shopping', path: '/shopping' },
  { name: 'History', path: '/history' },
  { name: 'Household', path: '/household' },
  { name: 'Settings', path: '/settings' },
] as const

// Controls that may stay under 44px, each with the reason.
const EXEMPT: { match: RegExp; reason: string }[] = [
  { match: /^Skip to/, reason: 'skip link, visible only on keyboard focus' },
]

async function undersized(page: Page) {
  return page.evaluate(() => {
    const out: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('button, a[href], [role="button"], [role="link"], [role="tab"]')) {
      const box = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      if (box.width === 0 || box.height === 0 || style.visibility === 'hidden') continue
      if (el.closest('[aria-hidden="true"]')) continue
      // An inline link inside a sentence is sized by its text (WCAG 2.5.8 inline exception).
      if (style.display === 'inline') continue
      if (box.width < 43.5 || box.height < 43.5) {
        const label = el.getAttribute('aria-label') || el.innerText.trim() || el.tagName
        out.push(`${label}|${Math.round(box.width)}x${Math.round(box.height)}`)
      }
    }
    return out
  })
}

for (const { name, path } of PAGES) {
  test(`phone: every control on ${name} is at least 44px each way`, async ({ page }) => {
    resetStage()
    stage.kind = 'account'
    await page.setViewportSize({ width: 390, height: 844 })
    await install(page)
    await page.goto(path)
    await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible()
    await page.waitForLoadState('networkidle')
    const small = (await undersized(page)).filter((entry) => !EXEMPT.some((e) => e.match.test(entry)))
    expect(small).toEqual([])
  })
}

test('desktop: buttons keep their compact height', async ({ page }) => {
  resetStage()
  stage.kind = 'account'
  await page.setViewportSize({ width: 1280, height: 800 })
  await install(page)
  await page.goto('/household')
  await page.waitForLoadState('networkidle')
  const heights = await page.getByRole('main').getByRole('button').evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height))
  expect(Math.min(...heights)).toBeLessThan(40)
})
