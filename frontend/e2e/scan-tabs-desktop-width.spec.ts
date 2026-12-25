import { expect, test } from '@playwright/test'

test('stock in/out tabs span the queue column at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  const tabs = page.getByRole('tablist').first()
  const queue = page.getByLabel('Scan queue entries')
  await expect(tabs).toBeVisible()
  await expect.poll(async () => {
    const tabBox = await tabs.boundingBox()
    const queueBox = await queue.boundingBox()
    if (tabBox === null || queueBox === null) return false
    return Math.abs(tabBox.width - queueBox.width) <= 2
  }).toBe(true)
})
