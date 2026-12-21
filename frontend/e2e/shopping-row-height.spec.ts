import { expect, test, type Page } from '@playwright/test'
import { routeShoppingStores } from './shoppingStoresFixture'

const provider = {
  id: 'kroger',
  displayName: 'Kroger',
  capabilities: {
    auth: 'oauth2_authorization_code',
    delivery: 'server_push',
    confirmation: 'per_request',
    mutation: 'add_only',
    identity: 'derived',
  },
  connectionState: 'connected',
  credentialsConfigured: true,
  credentials: {
    clientId: 'fixture-client',
    redirectUri: 'https://test-household.example/cb',
    modality: 'PICKUP',
    secretSet: true,
    source: 'saved',
  },
}

const longName = 'Organic extra virgin cold pressed olive oil in the big family sized tin'

const inventoryRow = (id: string, name: string) => ({
  item: {
    id,
    userId: 'user-1',
    productId: `product-${id}`,
    product: { id: `product-${id}`, name, category: 'Pantry', unitOfMeasure: 'boxes' },
    targetQuantity: 2,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 1,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
})

const line = (id: string, itemId: string, extra: Record<string, unknown> = {}) => ({
  id,
  itemId,
  quantity: 2,
  source: 'auto',
  note: '',
  purchasedAt: null,
  computedQuantity: 2,
  sent: 0,
  storeId: null,
  canSendToCart: false,
  touched: false,
  basis: { mode: 'target', instanceCount: 1, consumedUnits: 0, requested: 2, targetQuantity: 2 },
  ...extra,
})

const skippedRow = {
  id: 'item:tea',
  itemId: 'tea',
  name: 'Green tea',
  offListReason: 'zero_for_trip',
  sent: 0,
  storeId: null,
  canSendToCart: false,
  needsAttention: null,
  zeroForTrip: { entryId: 'l-skip', providerId: 'kroger', actorUserId: null, actorDisplayName: null, setAt: null },
}

async function stubList(page: Page) {
  await routeShoppingStores(page, { canConnect: true })
  await page.route('**/api/providers', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([provider]),
  }))
  await page.route('**/api/inventory', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([
      inventoryRow('rice', 'Rice'),
      inventoryRow('oil', longName),
      inventoryRow('tea', 'Green tea'),
      inventoryRow('jif', 'Peanut butter, creamy'),
    ]),
  }))
  await page.route('**/api/restock', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }))
  await page.route('**/api/shopping-list**', async (route) => {
    const request = route.request()
    if (request.method() !== 'GET' || new URL(request.url()).pathname !== '/api/shopping-list') {
      await route.continue()
      return
    }
    const lines = [
        line('l-rice', 'rice'),
        line('l-oil', 'oil'),
        line('l-tea', 'tea', { note: 'On sale $8.99' }),
        line('l-pb', 'jif', {
          group: {
            id: 'pb',
            name: 'Peanut butter',
            rule: 'favorite',
            ruleConfirmed: true,
            members: [
              { itemId: 'jif', productId: 'p1', name: 'Peanut butter, creamy', onHand: 1 },
              { itemId: 'skippy', productId: 'p2', name: 'Peanut butter, crunchy', onHand: 0 },
            ],
          },
        }),
    ]
    const body = request.url().includes('status=1')
      ? { cursor: 'c1', listStale: false, items: lines, offList: [skippedRow], stores: [], attentionGroups: [], storeDisabled: null, lastTripEndedAt: null, lastTripEndedBy: null }
      : lines
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

test.describe('shopping list row layout on a phone', () => {
  test('every row is the same height and the steppers line up', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await stubList(page)
    await page.goto('/shopping')
    const rows = page.locator('[data-ui~="shopping-row"]')
    await expect(rows).toHaveCount(4)
    await expect(page.getByText(longName)).toBeVisible()

    const heights: number[] = []
    const stepperLefts: number[] = []
    for (let i = 0; i < 4; i += 1) {
      const row = await rows.nth(i).boundingBox()
      const stepper = await rows.nth(i).getByRole('group', { name: /^Amount for / }).boundingBox()
      expect(row).not.toBeNull()
      expect(stepper).not.toBeNull()
      heights.push(row!.height)
      stepperLefts.push(stepper!.x)
      expect(stepper!.width).toBeCloseTo(132, 0)
    }
    await page.getByRole('button', { name: /Skipped this trip/ }).click()
    const skipped = page.getByTestId('shopping-not-on-list-row')
    await expect(skipped).toHaveCount(1)
    const skippedBox = await skipped.boundingBox()
    const skippedStepper = await skipped.getByRole('group', { name: /^Amount for / }).boundingBox()
    expect(skippedBox).not.toBeNull()
    expect(skippedStepper).not.toBeNull()
    heights.push(skippedBox!.height)
    stepperLefts.push(skippedStepper!.x)
    expect(skippedStepper!.width).toBeCloseTo(132, 0)
    for (const height of heights) expect(Math.abs(height - 64), `row heights ${heights.join(', ')}`).toBeLessThanOrEqual(1)
    for (const left of stepperLefts) expect(Math.abs(left - stepperLefts[0])).toBeLessThanOrEqual(1)
  })
})

test.describe('shopping list row thumbnails', () => {
  const measure = async (page: Page) => {
    const rows = page.locator('[data-ui~="shopping-row"]')
    await expect(rows).toHaveCount(4)
    await expect(page.getByText(longName)).toBeVisible()
    await page.getByRole('button', { name: /Skipped this trip/ }).click()
    const all = page.locator('[data-ui~="shopping-row"]').or(page.getByTestId('shopping-not-on-list-row'))
    await expect(all).toHaveCount(5)
    const heights: number[] = []
    for (let i = 0; i < 5; i += 1) heights.push((await all.nth(i).boundingBox())!.height)
    return { heights, thumbs: page.locator('[data-ui~="shopping-row-thumb"]') }
  }

  test('wide screens show a 48px picture in every row and keep rows 64px', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 })
    await stubList(page)
    await page.goto('/shopping')
    const { heights, thumbs } = await measure(page)
    await expect(thumbs).toHaveCount(5)
    for (let i = 0; i < 5; i += 1) {
      await expect(thumbs.nth(i)).toBeVisible()
      const box = (await thumbs.nth(i).boundingBox())!
      expect(box.width).toBeCloseTo(48, 0)
      expect(box.height).toBeCloseTo(48, 0)
    }
    for (const height of heights) expect(Math.abs(height - 64), `row heights ${heights.join(', ')}`).toBeLessThanOrEqual(1)
  })

  test('phones show no picture and rows stay 64px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await stubList(page)
    await page.goto('/shopping')
    const { heights, thumbs } = await measure(page)
    for (let i = 0; i < 5; i += 1) await expect(thumbs.nth(i)).toBeHidden()
    for (const height of heights) expect(Math.abs(height - 64), `row heights ${heights.join(', ')}`).toBeLessThanOrEqual(1)
  })
})
