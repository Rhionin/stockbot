import { expect, test } from '@playwright/test'
import { axeScan, resetSharedState } from './helpers'

for (const width of [390, 1280]) {
  test(`link and unlink an Open Food Facts account at ${width}px`, async ({ page, request }) => {
    await resetSharedState(request)
    await page.route('https://world.openfoodfacts.org/cgi/session.pl', (route) =>
      route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        body: '',
      }))
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/settings')

    await expect(page.getByText('Your login stays on this device.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Create an account on Open Food Facts ↗' })).toBeVisible()
    await page.getByLabel(/^Username/).fill('ada')
    await page.getByLabel(/^Password/).fill('correct-horse-battery')
    await page.getByRole('button', { name: 'Link account' }).click()
    await expect(page.getByText('Linked as ada')).toBeVisible()

    const results = await axeScan(page).analyze()
    expect(results.violations).toEqual([])

    await page.getByRole('button', { name: 'Unlink' }).click()
    await expect(page.getByRole('button', { name: 'Link account' })).toBeVisible()
    await expect(page.getByLabel(/^Password/)).toHaveValue('')
  })
}
