import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { resetSharedState } from './helpers'

// Captures the Google Play phone screenshots from the real app with a demo
// household. Runs only when STORE_LISTING_DIR is set:
//   STORE_LISTING_DIR=../docs/store-listing/screenshots npx playwright test store-listing-screenshots --trace off
const outDir = process.env.STORE_LISTING_DIR

const pantry = [
  { name: 'Peanut butter, creamy', category: 'Pantry', stock: 2, used: 1, target: 0 },
  { name: 'Peanut butter, crunchy', category: 'Pantry', stock: 1, used: 0, target: 0 },
  { name: 'Long-grain white rice', category: 'Pantry', stock: 3, used: 1, target: 2 },
  { name: 'Spaghetti', category: 'Pantry', stock: 4, used: 2, target: 4 },
  { name: 'Marinara sauce', category: 'Pantry', stock: 1, used: 2, target: 3 },
  { name: 'Black beans', category: 'Canned goods', stock: 5, used: 1, target: 4 },
  { name: 'Diced tomatoes', category: 'Canned goods', stock: 2, used: 2, target: 4 },
  { name: 'Chicken broth', category: 'Canned goods', stock: 3, used: 1, target: 2 },
  { name: 'Rolled oats', category: 'Breakfast', stock: 0, used: 2, target: 2 },
  { name: 'Honey', category: 'Breakfast', stock: 1, used: 0, target: 1 },
  { name: 'Olive oil', category: 'Baking & oils', stock: 0, used: 1, target: 1 },
  { name: 'All-purpose flour', category: 'Baking & oils', stock: 2, used: 0, target: 1 },
  { name: 'Frozen peas', category: 'Freezer', stock: 0, used: 3, target: 2 },
  { name: 'Paper towels', category: 'Household', stock: 0, used: 2, target: 2 },
]

type Seeded = { name: string; itemId: string; productId: string }

async function seedDemoHousehold(request: APIRequestContext): Promise<Seeded[]> {
  const seeded: Seeded[] = []
  for (const [index, entry] of pantry.entries()) {
    const barcode = String(490000000000 + index)
    expect((await request.post('/api/products', {
      data: { name: entry.name, category: entry.category, unitOfMeasure: 'unit', barcode },
    })).ok()).toBe(true)
    const products = await (await request.get('/api/products')).json() as { id: string; name: string }[]
    const product = products.find((candidate) => candidate.name === entry.name)
    if (!product) throw new Error(`missing ${entry.name}`)
    expect((await request.post('/api/products/overrides', { data: { barcode, productId: product.id } })).ok()).toBe(true)
    const item = await (await request.post(`/api/products/${product.id}/item`)).json() as { itemId: string }
    for (let count = 0; count < entry.stock + entry.used; count += 1) {
      expect((await request.post(`/api/inventory/${item.itemId}/instances`, { data: {} })).ok()).toBe(true)
    }
    seeded.push({ name: entry.name, itemId: item.itemId, productId: product.id })
  }
  // The first stock-in is the opening snapshot. Finishing it lets use and
  // restock targets count, as in a household that has been running a while.
  await request.post('/api/onboarding/complete')
  for (const [index, entry] of pantry.entries()) {
    const item = seeded[index]
    for (let count = 0; count < entry.used; count += 1) {
      expect((await request.post(`/api/inventory/${item.itemId}/stock-out`, { data: {} })).ok()).toBe(true)
    }
    if (entry.target > 0) {
      expect((await request.put(`/api/restock/items/${item.itemId}`, { data: { kind: 'amount', value: entry.target } })).ok()).toBe(true)
    }
  }
  const butter = seeded.filter((entry) => entry.name.startsWith('Peanut butter'))
  const group = await request.post('/api/groups', {
    data: { name: 'Peanut butter', productIds: butter.map((entry) => entry.productId) },
  })
  expect(group.ok(), await group.text()).toBe(true)
  return seeded
}

async function queueScans(request: APIRequestContext) {
  const session = await (await request.get('/api/auth/session')).json() as { user?: { id?: string }; activeHouseholdId?: string | null }
  const userId = session.user?.id ?? 'user-1'
  if (session.activeHouseholdId) {
    await request.patch(`/api/households/${encodeURIComponent(session.activeHouseholdId)}`, { data: { name: 'Home' } })
  }
  for (const barcode of ['490000000003', '490000000005', '490000000008']) {
    expect((await request.post('/api/scans', { data: { barcode, userId, direction: 'stock_in' } })).ok()).toBe(true)
  }
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle')
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {})))
    await new Promise(requestAnimationFrame)
  })
}

async function shot(page: Page, name: string) {
  if (!outDir) return
  await settle(page)
  await page.screenshot({ path: join(outDir, `${name}.png`) })
}

test.use({
  viewport: { width: 360, height: 640 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  ...(process.env.CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.CHROMIUM_PATH } } : {}),
})

test.describe.serial('store listing screenshots', () => {
  test.skip(!outDir, 'set STORE_LISTING_DIR to capture the Play screenshots')

  let seeded: Seeded[] = []

  test.beforeAll(async ({ request }) => {
    if (outDir) mkdirSync(outDir, { recursive: true })
    await resetSharedState(request)
    seeded = await seedDemoHousehold(request)
    await queueScans(request)
  })

  test('captures the phone screenshots', async ({ page }) => {
    await page.goto('/inventory')
    await expect(page.getByText('Long-grain white rice').first()).toBeVisible()
    await shot(page, '1-inventory')

    await page.goto('/')
    await shot(page, '2-scan-queue')

    await page.goto('/shopping')
    await page.getByRole('button', { name: 'Update the list' }).click()
    await settle(page)
    await page.getByRole('region', { name: 'Shopping plan entries' }).evaluate((region) => {
      const firstRow = region.querySelector('[data-ui~="shopping-row"]')
      if (!(firstRow instanceof HTMLElement)) throw new Error('shopping list is empty')
      firstRow.style.scrollMarginTop = '170px'
      firstRow.scrollIntoView({ block: 'start' })
    })
    await shot(page, '3-shopping-list')

    await page.goto('/inventory')
    await page.getByText('Running low', { exact: true }).first().click()
    await shot(page, '4-running-low')

    const spaghetti = seeded.find((entry) => entry.name === 'Spaghetti')
    if (!spaghetti) throw new Error('spaghetti not seeded')
    await page.goto(`/history?item=${spaghetti.itemId}`)
    await settle(page)
    await page.getByRole('heading', { name: 'History' }).last().evaluate((heading) => {
      heading.scrollIntoView({ block: 'center' })
    })
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await shot(page, '5-item-detail')

    await page.goto('/history')
    await shot(page, '6-history')
  })
})
