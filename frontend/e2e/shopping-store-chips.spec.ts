import { expect, test } from '@playwright/test'
import { install, resetStage } from './householdStageFixtures'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const store = (id: string, name: string, position: number) => ({
  id, name, kind: 'in_person', position, linkedProvider: null, locationId: null, locationChain: null, cartUrl: null, check: null,
})
const line = (id: string, itemId: string, storeIds?: string[]) => ({
  id, itemId, quantity: 1, source: 'manual', note: '', purchasedAt: null, sent: 0, storeId: null, canSendToCart: false, touched: false, ...(storeIds ? { storeIds } : {}),
})
const inventoryItem = (id: string, name: string) => ({
  item: { id, userId: 'u1', productId: `product-${id}`, product: { id: `product-${id}`, name, category: 'Pantry', unitOfMeasure: 'boxes' }, targetQuantity: null, createdAt: '2026-01-01T00:00:00Z', replenishmentMode: 'target' },
  instanceCount: 1, nearExpiryCount: 0, expiredCount: 0, needsAttention: false,
})

test.use({ viewport: { width: 390, height: 844 } })

test('switching store chips filters the shopping list at phone width', async ({ page }) => {
  resetStage()
  await install(page)
  await page.route('**/api/providers', (route) => route.fulfill(json([])))
  await page.route('**/api/stores', (route) => route.fulfill(json({
    stores: [store('smiths', "Smith's", 0), store('costco', 'Costco', 1)], defaultStoreId: null, lookupsEnabled: false, canConnect: false,
  })))
  await page.route('**/api/inventory', (route) => route.fulfill(json([inventoryItem('peas', 'Green Peas'), inventoryItem('rice', 'Brown Rice')])))
  await page.route('**/api/shopping-list*', (route) => route.fulfill(json([line('a', 'peas', ['smiths']), line('b', 'rice', ['costco'])])))

  await page.goto('/')
  await page.getByLabel('Email').fill('ada@example.com')
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.goto('/shopping')

  await expect(page.getByRole('group', { name: 'Green Peas', exact: true })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Brown Rice', exact: true })).toBeVisible()
  await page.getByRole('button', { name: "Smith's 1" }).click()
  await expect(page.getByRole('group', { name: 'Green Peas', exact: true })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Brown Rice', exact: true })).toBeHidden()
  await page.getByRole('button', { name: 'All 2' }).click()
  await expect(page.getByRole('group', { name: 'Brown Rice', exact: true })).toBeVisible()
})

test('many store chips stay on one scrolling row and the header icons are touch-sized', async ({ page }) => {
  resetStage()
  await install(page)
  const names = ["Smith's", 'Costco', 'Walmart', 'Target', 'Trader Joes', 'Whole Foods']
  await page.route('**/api/providers', (route) => route.fulfill(json([])))
  await page.route('**/api/stores', (route) => route.fulfill(json({
    stores: names.map((n, i) => store(`s${i}`, n, i)), defaultStoreId: null, lookupsEnabled: false, canConnect: false,
  })))
  await page.route('**/api/inventory', (route) => route.fulfill(json([inventoryItem('peas', 'Green Peas')])))
  await page.route('**/api/shopping-list*', (route) => route.fulfill(json([line('a', 'peas', ['s0'])])))

  await page.goto('/')
  await page.getByLabel('Email').fill('ada@example.com')
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.goto('/shopping')

  const row = page.getByRole('group', { name: 'Filter by store' })
  await expect(row.getByRole('button')).toHaveCount(names.length + 1)
  const tops = await row.getByRole('button').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
  expect(new Set(tops).size).toBe(1)
  expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)

  for (const name of ['Update the list', 'List tools']) {
    const box = await page.getByRole('button', { name, exact: true }).first().boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
  }
})

test('an empty store chip says nothing on the list is for that store', async ({ page }) => {
  resetStage()
  await install(page)
  await page.route('**/api/providers', (route) => route.fulfill(json([])))
  await page.route('**/api/stores', (route) => route.fulfill(json({
    stores: [store('smiths', "Smith's", 0), store('costco', 'Costco', 1)], defaultStoreId: null, lookupsEnabled: false, canConnect: false,
  })))
  await page.route('**/api/inventory', (route) => route.fulfill(json([inventoryItem('peas', 'Green Peas')])))
  await page.route('**/api/shopping-list*', (route) => route.fulfill(json([line('a', 'peas', ['smiths'])])))

  await page.goto('/')
  await page.getByLabel('Email').fill('ada@example.com')
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.goto('/shopping')

  await page.getByRole('button', { name: 'Costco 0' }).click()
  const toSend = page.getByRole('region', { name: 'To send' })
  await expect(toSend.getByRole('status')).toHaveText('Nothing on the list is for Costco yet.')
  await expect(toSend.getByRole('status')).toBeInViewport()
  await expect(toSend.getByRole('button', { name: 'Add an item' })).toBeVisible()
})
