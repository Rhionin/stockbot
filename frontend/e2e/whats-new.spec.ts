import { expect, test, type Page, type Route } from '@playwright/test'
import { axeScan, violationText } from './helpers'

// The dev server and the CI build both read e2e/fixtures/release-notes (vite.config.ts): seven valid
// weeks, newest 2026-12-28, plus a malformed 2026-10-18 that the page must skip.
const NOTE_URL = /\/\d{4}-\d{2}-\d{2}[^/]*\.md/

// The dev server also serves each note as a module (the glob's ?url import); only the page's fetch is stubbed.
type Handler = (route: Route) => Promise<void>
async function routeNotes(page: Page, handler: Handler) {
  await page.route(NOTE_URL, (route, request) => (request.resourceType() === 'fetch' ? handler(route) : route.fallback()))
}

const weekHeadings = (page: Page) => page.getByRole('heading', { level: 2 })

async function setScheme(page: Page, scheme: 'light' | 'dark') {
  await page.addInitScript((value) => {
    window.localStorage.setItem('stockbot-color-scheme', value)
  }, scheme)
}

async function failNotes(page: Page, status: () => number) {
  await routeNotes(page, (route) => route.fulfill({ status: status(), contentType: 'text/plain', body: 'nope' }))
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

test.describe('what is new page', () => {
  test('the menu lists What\'s new directly above Settings and opens the newest weeks', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Menu' }).click()
    await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible()
    const items = (await page.getByRole('menuitem').allTextContents()).map((text) => text.trim())
    expect(items.indexOf('Settings') - items.indexOf("What's new")).toBe(1)
    await page.getByRole('menuitem', { name: "What's new" }).click()
    await expect(page).toHaveURL(/\/whats-new$/)
    await expect(page.getByRole('menu')).toBeHidden()
    await expect(page.getByRole('heading', { level: 1, name: "What's new" })).toBeVisible()
    await expect(weekHeadings(page).first()).toBeVisible()
  })

  for (const timezoneId of ['Pacific/Honolulu', 'America/Denver', 'Asia/Tokyo']) {
    test.describe(`in ${timezoneId}`, () => {
      test.use({ timezoneId })

      test('weeks are newest first, labelled by calendar date, with empty sections hidden', async ({ page }) => {
        await page.goto('/whats-new')
        await expect(weekHeadings(page).first()).toBeVisible()
        expect(await weekHeadings(page).allTextContents()).toEqual([
          'Week of Dec 28, 2026–Jan 3, 2027',
          'Week of Nov 1–7, 2026',
          'Week of Oct 25–31, 2026',
          'Week of Oct 11–17, 2026',
        ])
        const nov = page.locator("[data-ui~='whats-new-week']").nth(1)
        await expect(nov.getByRole('heading', { level: 3 })).toHaveText(['New'])
      })
    })
  }

  test('a malformed middle week is skipped with no alert', async ({ page }) => {
    await page.goto('/whats-new')
    await expect(weekHeadings(page).first()).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByText('Oct 18', { exact: false })).toHaveCount(0)
    await expect(page.getByText('malformed on purpose')).toHaveCount(0)
  })

  test('when every week is malformed the page shows the error', async ({ page }) => {
    await routeNotes(page, (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: '## Coming soon\n- nope\n' }))
    await page.goto('/whats-new')
    await expect(page.getByRole('alert')).toContainText("We couldn't load what's new")
    await expect(weekHeadings(page)).toHaveCount(0)
  })

  test('Try again recovers and moves focus to the heading', async ({ page }) => {
    let failing = true
    await routeNotes(page, (route) => (failing
      ? route.fulfill({ status: 500, contentType: 'text/plain', body: 'nope' })
      : route.continue()))
    await page.goto('/whats-new')
    const retry = page.getByRole('button', { name: 'Try again' })
    await expect(page.getByRole('alert')).toBeVisible()
    failing = false
    await retry.click()
    await expect(weekHeadings(page).first()).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: "What's new" })).toBeFocused()
  })

  test('Try again that fails again shows the alert again at the same width', async ({ page }) => {
    await failNotes(page, () => 500)
    await page.goto('/whats-new')
    const retry = page.getByRole('button', { name: 'Try again' })
    await expect(retry).toBeVisible()
    const before = (await retry.boundingBox())?.width ?? 0
    await retry.click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(retry).toBeEnabled()
    expect(Math.abs(((await retry.boundingBox())?.width ?? 0) - before)).toBeLessThan(1)
    await expect(weekHeadings(page)).toHaveCount(0)
  })

  test('Show older weeks reveals the rest and focuses the first new week', async ({ page }) => {
    await page.goto('/whats-new')
    await expect(weekHeadings(page)).toHaveCount(4)
    await page.getByRole('button', { name: 'Show older weeks' }).click()
    await expect(weekHeadings(page)).toHaveCount(7)
    await expect(weekHeadings(page).nth(4)).toBeFocused()
    await expect(page.getByRole('button', { name: 'Show older weeks' })).toHaveCount(0)
  })

  test('320px at 125% has no horizontal scroll', async ({ page }) => {
    await page.addInitScript(() => {
      document.documentElement.style.setProperty('font-size', '125%', 'important')
    })
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/whats-new')
    await expect(weekHeadings(page).first()).toBeVisible()
    await page.getByRole('button', { name: 'Show older weeks' }).click()
    await expectNoHorizontalScroll(page)
  })

  test('loading shows a busy placeholder that does not move the heading', async ({ page }) => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    await routeNotes(page, async (route) => {
      await gate
      await route.continue()
    })
    await page.goto('/whats-new')
    await expect(page.getByRole('status')).toHaveText('Loading updates…')
    const h1 = page.getByRole('heading', { level: 1, name: "What's new" })
    const before = (await h1.boundingBox())?.y
    release()
    await expect(weekHeadings(page).first()).toBeVisible()
    expect((await h1.boundingBox())?.y).toBe(before)
  })

  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    for (const scheme of ['light', 'dark'] as const) {
      test(`no accessibility violations at ${viewport.width}px (${scheme})`, async ({ page }) => {
        await setScheme(page, scheme)
        await page.setViewportSize(viewport)
        await page.goto('/whats-new')
        await expect(weekHeadings(page).first()).toBeVisible()
        const results = await axeScan(page).analyze()
        expect(violationText(results.violations)).toBe('')
      })
    }
  }
})
