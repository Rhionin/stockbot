import { expect, test, type Page } from '@playwright/test'
import { axeScan, rewriteJson, settleRoutes, violationText } from './helpers'

const viewports = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 860 },
]

async function mockCategories(page: Page) {
  await rewriteJson<{ categories: unknown[] }>(page, '**/api/restock', (body) => {
    const label = { valueLabel: '3 months', sourceLabel: 'Household default' }
    body.categories = [
      { id: 'c-pantry', name: 'Pantry staples with a deliberately long category name that must wrap', items: 12, ownTargets: 2, ...label },
      { id: 'c-dairy', name: 'Dairy', items: 3, ownTargets: 0, valueLabel: 'Not restocked', sourceLabel: 'Set for this category' },
      { id: 'c-empty-a', name: 'Produce', items: 0, ownTargets: 0, ...label },
      { id: 'c-empty-b', name: 'Breads & bakery', items: 0, ownTargets: 0, ...label },
    ]
  })
}

const shownNames = ['Pantry staples with a deliberately long category name that must wrap', 'Dairy']

async function setScheme(page: Page, scheme: 'light' | 'dark') {
  await page.evaluate((value) => {
    window.localStorage.setItem('stockbot-color-scheme', value)
    document.documentElement.setAttribute('data-color-scheme', value)
  }, scheme)
  await page.reload()
  await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-color-scheme'))).toBe(scheme)
}

for (const vp of viewports) {
  test.describe(`categories list at ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('rows are laid out as a clean list', async ({ page }, info) => {
      await mockCategories(page)
      await page.goto('/inventory?filter=categories')
      const rows = page.locator("[data-ui~='category-row']")
      await expect(rows).toHaveCount(2)
      for (let i = 0; i < 2; i++) {
        const row = rows.nth(i)
        const height = (await row.boundingBox())!.height
        expect(height).toBeGreaterThanOrEqual(44)
        const name = (await row.getByText(shownNames[i], { exact: true }).boundingBox())!
        const meta = (await row.getByText(/^\d+ items?\b/).boundingBox())!
        expect(meta.y).toBeGreaterThanOrEqual(name.y + name.height - 1)
        const value = (await row.getByText(/^(3 months|Not restocked)$/).boundingBox())!
        const rowBox = (await row.boundingBox())!
        expect(value.x).toBeGreaterThanOrEqual(Math.max(name.x + name.width, meta.x + meta.width) - 1)
        expect(value.x + value.width).toBeGreaterThan(rowBox.x + rowBox.width * 0.6)
        expect(name.x).toBeLessThan(rowBox.x + rowBox.width * 0.2)
      }
      await expect(rows.first()).toContainText('12 items · 2 set their own target')
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
      expect(sideways).toBe(false)
      await page.screenshot({ path: info.outputPath(`categories-${vp.name}.png`), fullPage: true })
    })

    test('empty categories hide behind a disclosure and a row opens its category', async ({ page }) => {
      await mockCategories(page)
      await page.goto('/inventory?filter=categories')
      const toggle = page.getByRole('button', { name: 'Show 2 empty categories' })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByText('Produce')).toBeHidden()
      await toggle.click()
      const hide = page.getByRole('button', { name: 'Hide empty categories' })
      await expect(hide).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByText('Produce')).toBeVisible()
      await hide.click()
      await expect(page.getByRole('button', { name: 'Show 2 empty categories' })).toHaveAttribute('aria-expanded', 'false')
      await page.getByRole('button', { name: /^Dairy/ }).click()
      await expect(page).toHaveURL(/\/inventory\/categories\/c-dairy$/)
      await expect(page.getByRole('heading', { name: 'Dairy', level: 1 })).toBeVisible()
      await settleRoutes(page)
    })

    for (const scheme of ['light', 'dark'] as const) {
      test(`passes axe in ${scheme}`, async ({ page }) => {
        await mockCategories(page)
        await page.goto('/inventory?filter=categories')
        await setScheme(page, scheme)
        await page.getByRole('button', { name: 'Show 2 empty categories' }).click()
        const results = await axeScan(page).include('.category-list').analyze()
        expect(results.violations, violationText(results.violations)).toEqual([])
      })
    }
  })
}
