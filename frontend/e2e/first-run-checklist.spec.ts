import { expect, test } from '@playwright/test'
import { install, resetStage } from './householdStageFixtures'

test('a new household sees the first-run checklist, ticks it from real state and dismisses it for good', async ({ page }) => {
  resetStage()
  await install(page)
  let items: unknown[] = []
  let scans: unknown[] = []
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route('**/api/scans/history*', (route) => route.fulfill(json(scans)))
  await page.route('**/api/inventory', (route) => route.fulfill(json(items)))
  await page.route('**/api/devices', (route) => route.fulfill(json({ devices: [] })))
  await page.route('**/api/households/hh-1/kroger-app', (route) => route.fulfill(json({ configured: false, status: 'ok', canManage: true })))

  await page.goto('/')
  await page.getByLabel('Email').fill('ada@example.com')
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery')
  await page.getByRole('button', { name: 'Sign in' }).click()

  const checklist = page.getByRole('region', { name: 'Getting started' })
  await expect(checklist).toBeVisible()
  await expect(checklist.getByRole('link', { name: 'Scanner setup' })).toBeVisible()
  await expect(checklist.getByRole('link', { name: 'Store setup' })).toBeVisible()
  const itemStep = checklist.getByRole('listitem').filter({ hasText: 'Add an item by hand' })
  await expect(itemStep).not.toContainText('(done)')

  items = [{ item: { productId: 'p1' }, instanceCount: 1 }]
  scans = [{ id: 's1' }]
  await page.reload()
  await expect(checklist.getByRole('listitem').filter({ hasText: 'Add an item by hand' })).toContainText('(done)')
  await expect(checklist.getByRole('listitem').filter({ hasText: 'Scan something with the camera' })).toContainText('(done)')

  await checklist.getByRole('button', { name: 'Dismiss checklist' }).click()
  await expect(checklist).toBeHidden()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Scan queue' })).toBeVisible()
  await expect(checklist).toBeHidden()
})

for (const [width, height] of [[390, 844], [320, 700]] as const) {
  test(`Store setup opens the household page at the Store app section at ${width}px`, async ({ page }) => {
    resetStage()
    await install(page)
    await page.setViewportSize({ width, height })
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    await page.route('**/api/scans/history*', (route) => route.fulfill(json([])))
    await page.route('**/api/inventory', (route) => route.fulfill(json([])))
    await page.route('**/api/devices', (route) => route.fulfill(json({ devices: [] })))
    await page.route('**/api/households/hh-1/kroger-app', (route) => route.fulfill(json({
      configured: false, clientIdLast4: null, redirectUri: 'https://test-household.example/cb', modality: 'PICKUP',
      productAccess: 'unknown', status: 'not_set_up', canManage: true,
    })))

    await page.goto('/')
    await page.getByLabel('Email').fill('ada@example.com')
    await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery')
    await page.getByRole('button', { name: 'Sign in' }).click()

    await page.getByRole('region', { name: 'Getting started' }).getByRole('link', { name: 'Store setup' }).click()
    await expect(page).toHaveURL(/\/household#store-app$/)
    const heading = page.getByRole('heading', { name: 'Store app', level: 3 })
    await expect(heading).toBeFocused()
    // Scrolling to the heading can land a fraction of a pixel short, so allow a sliver clipped.
    await expect(heading).toBeInViewport({ ratio: 0.95 })

    await page.goBack()
    await expect(page.getByRole('heading', { name: 'Scan queue' })).toBeVisible()
  })
}
