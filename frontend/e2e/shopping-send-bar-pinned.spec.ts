import { expect, test, type Page } from '@playwright/test'
import { routeShoppingStores } from './shoppingStoresFixture'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const krogerProvider = {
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
}

const count = 30
const ids = Array.from({ length: count }, (_, n) => `item-${n + 1}`)
const inventory = ids.map((id, n) => ({
  item: {
    id,
    userId: 'user-1',
    productId: `product-${id}`,
    product: { id: `product-${id}`, name: `Pantry staple ${n + 1}`, category: 'Pantry', unitOfMeasure: 'boxes' },
    targetQuantity: null,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 0,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
}))
const lines = ids.map((id, n) => ({ id: `line-${n + 1}`, itemId: id, quantity: 1, source: 'manual', purchasedAt: null }))

async function openLongList(page: Page) {
  await page.route('**/api/auth/session', (route) => route.fulfill(json({
    kind: 'account',
    user: { id: 'user-1', email: 'admin@testhousehold.test', name: 'Admin User' },
    memberships: [{ householdId: 'hh-test', name: 'Test Household', role: 'owner', deletedAt: null }],
    households: [{ id: 'hh-test', name: 'Test Household', role: 'owner', deletedAt: null }],
    activeHouseholdId: 'hh-test',
    operator: false,
  })))
  await page.route('**/api/providers', (route) => route.fulfill(json([krogerProvider])))
  await routeShoppingStores(page, { canConnect: true, storeName: 'Kroger' })
  await page.route('**/api/shopping-list**', (route) => route.fulfill(json(lines)))
  await page.route('**/api/inventory', (route) => route.fulfill(json(inventory)))
  await page.route('**/api/restock', (route) => route.fulfill({ status: 404, body: 'not found' }))
  await page.goto('/shopping')
  await expect(page.getByRole('group', { name: `Pantry staple ${count}`, exact: true })).toBeAttached()
}

async function scrollListTo(page: Page, where: 'middle' | 'bottom') {
  const main = page.locator("[data-ui~='app-shell-main']")
  const target = await main.evaluate((el, at) => {
    const max = el.scrollHeight - el.clientHeight
    const top = at === 'bottom' ? max : Math.round(max / 2)
    el.scrollTo(0, top)
    return top
  }, where)
  expect(target).toBeGreaterThan(0)
  await expect.poll(() => main.evaluate((el) => Math.round(el.scrollTop))).toBeGreaterThanOrEqual(target - 1)
}

async function expectSendInReach(page: Page) {
  const send = page.getByRole('button', { name: 'Send to Kroger' })
  await expect(send).toBeInViewport()
  const sendBox = (await send.boundingBox())!
  const headerBox = (await page.locator("[data-ui~='app-shell-header']").boundingBox())!
  const navBox = (await page.getByRole('navigation', { name: 'Sections' }).boundingBox())!
  // Clear of the fixed header above and the tab bar below.
  expect(sendBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1)
  expect(sendBox.y + sendBox.height).toBeLessThanOrEqual(navBox.y + 1)
}

// Once the list has scrolled, the pinned bar sits right under the header, so no
// row shows in a gap between them.
async function expectBarFlushUnderHeader(page: Page) {
  const barBox = (await page.locator("[data-ui~='shopping-send-bar']").boundingBox())!
  const headerBox = (await page.locator("[data-ui~='app-shell-header']").boundingBox())!
  expect(Math.abs(barBox.y - (headerBox.y + headerBox.height))).toBeLessThanOrEqual(2)
}

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 700 }]) {
  test(`Send stays in reach while a long list scrolls at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await openLongList(page)
    await expectSendInReach(page)

    await scrollListTo(page, 'middle')
    await expectSendInReach(page)
    await expectBarFlushUnderHeader(page)

    await scrollListTo(page, 'bottom')
    await expectSendInReach(page)
    await expect(page.getByRole('group', { name: `Pantry staple ${count}`, exact: true })).toBeInViewport()
  })
}
