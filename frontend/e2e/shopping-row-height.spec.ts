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
        line('l-rice', 'rice', { planBasis: { onHand: 1, target: { kind: 'amount', value: 3 }, short: 2 } }),
        line('l-oil', 'oil', { planBasis: { onHand: 1, target: { kind: 'months', value: 2, par: 3, units: 3 }, short: 2 } }),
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
  test('every row is the same height and the amount chips line up', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await stubList(page)
    await page.goto('/shopping')
    const rows = page.locator('[data-ui~="shopping-row"]')
    await expect(rows).toHaveCount(4)
    await expect(page.getByText(longName)).toBeVisible()

    const heights: number[] = []
    const chipRights: number[] = []
    for (let i = 0; i < 4; i += 1) {
      const row = await rows.nth(i).boundingBox()
      const chip = await rows.nth(i).getByRole('button', { name: /^Change amount for / }).boundingBox()
      expect(row).not.toBeNull()
      expect(chip).not.toBeNull()
      heights.push(row!.height)
      chipRights.push(chip!.x + chip!.width)
      expect(chip!.width).toBeLessThanOrEqual(80)
    }
    await page.getByRole('button', { name: /Skipped this trip/ }).click()
    const skipped = page.getByTestId('shopping-not-on-list-row')
    await expect(skipped).toHaveCount(1)
    const skippedBox = await skipped.boundingBox()
    const skippedChip = await skipped.getByRole('button', { name: /^Change amount for / }).boundingBox()
    expect(skippedBox).not.toBeNull()
    expect(skippedChip).not.toBeNull()
    heights.push(skippedBox!.height)
    chipRights.push(skippedChip!.x + skippedChip!.width)
    for (const height of heights) expect(Math.abs(height - 64), `row heights ${heights.join(', ')}`).toBeLessThanOrEqual(1)
    for (const right of chipRights) expect(Math.abs(right - chipRights[0]), `chip right edges ${chipRights.join(', ')}`).toBeLessThanOrEqual(1)
  })
})

test.describe('shopping list amount chip on a phone', () => {
  for (const width of [390, 320]) {
    test(`item names get most of the row at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await stubList(page)
      await page.goto('/shopping')
      const rows = page.locator('[data-ui~="shopping-row"]')
      await expect(rows).toHaveCount(4)
      await expect(page.getByText(longName)).toBeVisible()
      for (let i = 0; i < 4; i += 1) {
        const row = (await rows.nth(i).boundingBox())!
        const text = (await rows.nth(i).locator('[data-ui~="shopping-row-name"]').boundingBox())!
        expect(text.width, `name room in row ${i} at ${width}px`).toBeGreaterThanOrEqual(100)
        // Rows without the group's pick button give the name at least half the row.
        if (await rows.nth(i).getByRole('button', { name: /^Pick a different/ }).count() === 0) {
          expect(text.width / row.width, `name share of row ${i} at ${width}px`).toBeGreaterThanOrEqual(0.5)
        }
      }
      // A short name shows whole, with no ellipsis.
      const rice = page.locator('[data-ui~="shopping-row-name"]').filter({ hasText: 'Rice' })
      expect(await rice.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    })

    test(`the amount chip opens a sheet and Done saves the new amount at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await stubList(page)
      const saved: number[] = []
      await page.route('**/api/shopping-list/items/l-rice/adjustment**', async (route) => {
        if (route.request().method() !== 'PUT') return route.fallback()
        const body = route.request().postDataJSON() as { adjustment: number }
        saved.push(body.adjustment)
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ adjustment: body.adjustment }) })
      })
      await page.goto('/shopping')
      const chip = page.getByRole('button', { name: 'Change amount for Rice, now 2' })
      await expect(chip).toHaveText('Buy 2')
      await expect(page.getByRole('button', { name: 'One more Rice' })).toHaveCount(0)

      await chip.click()
      const sheet = page.getByRole('dialog', { name: 'Rice to buy' })
      await expect(sheet).toBeVisible()
      const more = sheet.getByRole('button', { name: 'One more Rice' })
      const moreBox = (await more.boundingBox())!
      expect(moreBox.width).toBeGreaterThanOrEqual(44)
      expect(moreBox.height).toBeGreaterThanOrEqual(44)
      // The sheet shows where the 2 comes from: at home + to buy = target.
      await expect(sheet.locator('[data-ui~="shopping-amount-sum"]')).toHaveText(/At home\s*1 boxes\s*Target\s*your target\s*3 boxes\s*To reach target\s*2 boxes/)
      await expect(sheet.getByText("You'll have 3 boxes after this trip.")).toBeVisible()
      await more.click()
      await expect(sheet.getByRole('textbox', { name: 'Amount for Rice' })).toHaveValue('3')
      await expect(sheet.getByText("You'll have 4 boxes after this trip.")).toBeVisible()
      await sheet.getByRole('button', { name: 'Done' }).click()
      await expect(sheet).toBeHidden()
      await expect.poll(() => saved).toEqual([3])
      // The row stays on the list page, not the item's details.
      await expect(page).toHaveURL(/\/shopping(?!.*item=)/)
    })
  }

  test('a months-worth target shows its stock level in item units', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await stubList(page)
    await page.goto('/shopping')
    await page.getByRole('button', { name: `Change amount for ${longName}, now 2` }).click()
    const sheet = page.getByRole('dialog', { name: `${longName} to buy` })
    await expect(sheet.locator('[data-ui~="shopping-amount-sum"]')).toHaveText(/At home\s*1 boxes\s*Target\s*2 months' worth\s*3 boxes\s*To reach target\s*2 boxes/)
    await expect(sheet.getByText("You'll have 3 boxes after this trip.")).toBeVisible()
  })

  test('the chip is a 44px touch target', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 })
    await stubList(page)
    await page.goto('/shopping')
    const chips = page.locator('[data-ui~="shopping-row"] [data-ui~="shopping-amount-chip"]')
    await expect(chips).toHaveCount(4)
    for (let i = 0; i < 4; i += 1) {
      const box = (await chips.nth(i).boundingBox())!
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
    }
  })

  test('wide screens keep the stepper in the row', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 })
    await stubList(page)
    await page.goto('/shopping')
    await expect(page.getByRole('button', { name: 'One more Rice' })).toBeVisible()
    await expect(page.locator('[data-ui~="shopping-amount-chip"]')).toHaveCount(0)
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
