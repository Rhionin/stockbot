import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

async function createProduct(request: APIRequestContext, name: string, category: string) {
  const response = await request.post('/api/products', { data: { name, category, unitOfMeasure: 'each' } })
  if (!response.ok()) throw new Error(`create ${name}: ${response.status()} ${await response.text()}`)
  return response.json() as Promise<{ id: string }>
}

async function createGroup(request: APIRequestContext, name: string, productId: string) {
  const response = await request.post('/api/groups', { data: { name, productIds: [productId] } })
  if (!response.ok()) throw new Error(`group ${name}: ${await response.text()}`)
  return response.json() as Promise<{ id: string }>
}

async function backControl(page: Page, destination: string) {
  const back = page.getByRole('link', { name: `Back to ${destination}` })
  await expect(back).toBeVisible()
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  return back
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport })

    test('a category goes back to Inventory with the same filter', async ({ page, request }) => {
      const restock = await request.get('/api/restock')
      expect(restock.ok()).toBe(true)
      const { categories } = await restock.json() as { categories: { id: string; name: string }[] }
      expect(categories.length).toBeGreaterThan(0)
      const target = categories[0]!
      await page.goto('/inventory')
      await page.getByRole('group', { name: 'Filter inventory' }).getByRole('button', { name: 'Categories' }).click()
      await expect(page).toHaveURL(/\/inventory\?filter=categories/)
      const toggle = page.getByRole('button', { name: /^Show \d+ empty/ })
      const row = page.locator('[data-ui~="category-row"]').filter({ hasText: target.name })
      await expect(row.or(toggle).first()).toBeVisible()
      if (await row.count() === 0) await toggle.click()
      await expect(row.first()).toBeVisible()
      await row.first().click()
      await expect(page).toHaveURL(/\/inventory\/categories\//)
      await (await backControl(page, 'Inventory')).click()
      await expect(page).toHaveURL(/\/inventory\?filter=categories/)
      await expect(page.getByRole('group', { name: 'Filter inventory' }).getByRole('button', { name: 'Categories' }))
        .toHaveAttribute('aria-pressed', 'true')
    })

    test('a group history opened directly goes back to that group', async ({ page, request }) => {
      const product = await createProduct(request, `Back group item ${viewport.width}`, 'Back group category')
      const group = await createGroup(request, `Back group ${viewport.width}`, product.id)
      await page.goto(`/groups/${group.id}/history`)
      await (await backControl(page, 'Group')).click()
      await expect(page).toHaveURL(new RegExp(`/groups/${group.id}$`))
      await (await backControl(page, 'Inventory')).focus()
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(/\/inventory/)
    })

    test('category suggestions and menu pages have a named back control', async ({ page }) => {
      await page.goto('/settings/categories')
      await (await backControl(page, 'Settings')).click()
      await expect(page).toHaveURL(/\/settings$/)
      for (const path of ['/settings', '/household', '/devices', '/whats-new', '/diagnostics']) {
        await page.goto(path)
        await backControl(page, 'Scan Queue')
      }
      await page.goto('/settings')
      await page.getByRole('link', { name: 'Back to Scan Queue' }).click()
      await expect(page).toHaveURL(/\/$/)
    })

    test('section pages show no back control', async ({ page }) => {
      for (const path of ['/', '/inventory', '/history', '/shopping']) {
        await page.goto(path)
        await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible()
        await expect(page.getByRole('link', { name: /^Back to / })).toHaveCount(0)
      }
    })
  })
}
