import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })

test('filter chips stay on one scrollable row on a phone', async ({ page }) => {
  const consoleErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') consoleErrors.push(message.text())
  })
  await page.goto('/inventory')
  const filters = page.getByRole('group', { name: 'Filter inventory' })
  const chips = filters.getByRole('button')
  await expect(chips.first()).toBeVisible()
  const count = await chips.count()
  expect(count).toBeGreaterThanOrEqual(5)
  const tops = await chips.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)))
  expect(new Set(tops).size).toBe(1)

  const last = filters.getByRole('button', { name: /^Not restocked/ })
  await last.scrollIntoViewIfNeeded()
  await last.click()
  await expect(last).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
  expect(consoleErrors.filter((text) => text.includes('Unexpected text node'))).toEqual([])
})
