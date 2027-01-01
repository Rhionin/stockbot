import { expect, test, type Page } from '@playwright/test'
import { routeShoppingStores } from './shoppingStoresFixture'

const householdName = 'Test Household'

const krogerProvider = (connectionState: 'disconnected' | 'reauth_required' | 'connected') => ({
  id: 'kroger',
  displayName: 'Kroger',
  capabilities: {
    auth: 'oauth2_authorization_code',
    delivery: 'server_push',
    confirmation: 'per_request',
    mutation: 'add_only',
    identity: 'derived',
  },
  connectionState,
  credentialsConfigured: true,
})

const noTarget = { entryId: null, itemId: null, groupId: null, productId: null, providerId: null }

const connectionRow = (lineKey: string, name: string, owner: boolean, reason: 'not_connected' | 'reconnect_required') => ({
  lineKey,
  name,
  storeId: 'st-e2e-1',
  needsAttention: {
    reason,
    others: [],
    stuck: false,
    fix: {
      code: 'connect_store',
      allowed: owner,
      who: owner ? null : { role: 'owner' },
      target: { ...noTarget, providerId: 'kroger' },
    },
  },
})

const unsureRow = {
  lineKey: 'item:oats',
  name: 'Oats',
  storeId: 'st-e2e-1',
  needsAttention: {
    reason: 'send_unsure',
    detail: 'request_incomplete',
    others: [],
    stuck: false,
    fix: {
      code: 'resolve_unknown',
      allowed: true,
      who: null,
      target: { ...noTarget, entryId: 'entry-oats', providerId: 'kroger' },
    },
  },
}

const statusBody = (items: unknown[]) => ({
  cursor: 'c1',
  listStale: false,
  items,
  offList: [],
  attentionGroups: [],
  lastTripEndedAt: null,
  lastTripEndedBy: null,
  storeDisabled: null,
})

type Mocks = {
  role: 'owner' | 'member'
  connectionState?: 'disconnected' | 'reauth_required' | 'connected'
  /** The flagged rows each `?status=1` read returns; read at request time so a test can change it. */
  statuses: () => unknown[]
  /** Inventory rows, so a flagged row can be traced back to its product. */
  inventory?: unknown[]
}

async function installMocks(page: Page, mocks: Mocks) {
  await page.route('**/api/auth/session', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        kind: 'account',
        user: { id: 'user-1', email: 'user@testhousehold.test', name: 'User' },
        memberships: [{ householdId: 'hh-test', name: householdName, role: mocks.role, deletedAt: null }],
        households: [{ id: 'hh-test', name: householdName, role: mocks.role, deletedAt: null }],
        activeHouseholdId: 'hh-test',
        operator: false,
      }),
    })
  })
  await page.route('**/api/providers', async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([krogerProvider(mocks.connectionState ?? 'disconnected')]),
    })
  })
  await routeShoppingStores(page, { canConnect: mocks.role === 'owner', storeName: 'Kroger' })
  await page.route('**/api/shopping-list**', async (route) => {
    const url = route.request().url()
    if (route.request().method() !== 'GET' || url.includes('/export')) return route.continue()
    if (url.includes('status=1')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(statusBody(mocks.statuses())) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
  })
  await page.route('**/api/inventory', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mocks.inventory ?? []) })
  })
  await page.route('**/api/restock', async (route) => {
    await route.fulfill({ status: 404, body: 'not found' })
  })
}

const connectionRows = (owner: boolean, reason: 'not_connected' | 'reconnect_required' = 'not_connected') => [
  connectionRow('item:oats', 'Oats', owner, reason),
  connectionRow('item:milk', 'Milk', owner, reason),
]

test('owner sees one heading, the item names and a Connect button', async ({ page }) => {
  await installMocks(page, { role: 'owner', statuses: () => connectionRows(true) })
  await page.goto('/shopping')
  await expect(page.getByRole('heading', { name: 'Needs attention (2)' })).toBeVisible()
  await expect(page.getByText("2 items can't be sent until your Kroger account is connected.")).toHaveCount(1)
  const section = page.getByRole('region', { name: 'Needs attention (2)' })
  await expect(section.getByRole('listitem')).toHaveText(['Milk', 'Oats'])
  await expect(section.getByRole('button', { name: 'Connect your Kroger account' })).toBeVisible()
  // The store panel's own Connect stays out of the way while the section shows the problem.
  await expect(page.getByRole('button', { name: /connect/i })).toHaveCount(1)
})

test('owner sees Reconnect when the login expired', async ({ page }) => {
  await installMocks(page, { role: 'owner', connectionState: 'reauth_required', statuses: () => connectionRows(true, 'reconnect_required') })
  await page.goto('/shopping')
  await expect(page.getByText("2 items can't be sent until your Kroger account is reconnected.")).toBeVisible()
  await expect(page.getByRole('region', { name: 'Needs attention (2)' }).getByRole('button', { name: 'Reconnect Kroger' })).toBeVisible()
  await expect(page.getByRole('button', { name: /connect/i })).toHaveCount(1)
})

test('member is told to ask a household admin, once, with no Connect button in the section', async ({ page }) => {
  await installMocks(page, { role: 'member', statuses: () => connectionRows(false) })
  await page.goto('/shopping')
  const section = page.getByRole('region', { name: 'Needs attention (2)' })
  await expect(section.getByText('Ask a household admin to connect your Kroger account.')).toBeVisible()
  await expect(section.getByRole('button')).toHaveCount(0)
  await expect(page.getByText('Ask a household admin to connect your Kroger account.')).toHaveCount(1)
})

test('member whose login expired is told to ask an admin to reconnect', async ({ page }) => {
  await installMocks(page, { role: 'member', connectionState: 'reauth_required', statuses: () => connectionRows(false, 'reconnect_required') })
  await page.goto('/shopping')
  await expect(page.getByText('Ask a household admin to reconnect your Kroger account.')).toHaveCount(1)
  await expect(page.getByText('Ask a household admin to connect your Kroger account.')).toHaveCount(0)
})

test('answering "It\'s in my cart" saves the answer and the row leaves the section', async ({ page }) => {
  let answer: unknown = null
  await installMocks(page, { role: 'owner', connectionState: 'connected', statuses: () => (answer === null ? [unsureRow] : []) })
  await page.route('**/api/shopping-list/items/entry-oats/unknown-resolution', async (route) => {
    answer = route.request().postDataJSON()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entryId: 'entry-oats' }) })
  })
  await page.goto('/shopping')
  await expect(page.getByText('Might not have reached your Kroger cart. Check your cart.')).toBeVisible()
  await page.getByRole('button', { name: "It's in my cart: Oats" }).click()
  await expect(page.getByRole('heading', { name: /Needs attention/ })).toHaveCount(0)
  expect(answer).toEqual({ provider: 'kroger', reachedProvider: true })
})

test('at 390px the section stacks with 44px actions and no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installMocks(page, { role: 'owner', statuses: () => connectionRows(true) })
  await page.goto('/shopping')
  const button = page.getByRole('region', { name: 'Needs attention (2)' }).getByRole('button', { name: 'Connect your Kroger account' })
  await expect(button).toBeVisible()
  const box = await button.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  const sectionBox = await page.getByRole('region', { name: 'Needs attention (2)' }).boundingBox()
  const sentenceBox = await page.getByText("2 items can't be sent until your Kroger account is connected.").boundingBox()
  const nameBox = await page.getByRole('region', { name: 'Needs attention (2)' }).getByRole('listitem').first().boundingBox()
  expect(sentenceBox?.y ?? 0).toBeLessThan(box?.y ?? 0)
  expect(box?.y ?? 0).toBeLessThan(nameBox?.y ?? 0)
  expect((sectionBox?.x ?? 0) + (sectionBox?.width ?? 0)).toBeLessThanOrEqual(390)
})

const noBarcodeRow = {
  lineKey: 'item:beef',
  name: 'Ground beef',
  storeId: 'st-e2e-1',
  needsAttention: {
    reason: 'no_barcode',
    detail: 'no_upc',
    others: [],
    stuck: false,
    fix: { code: 'none', allowed: false, who: null, target: { ...noTarget, itemId: 'item-beef' } },
  },
}

const beefInventory = [{
  item: {
    id: 'item-beef',
    userId: 'user-1',
    productId: 'prod-beef',
    product: { id: 'prod-beef', name: 'Ground beef', category: 'Meat', unitOfMeasure: 'bags' },
    targetQuantity: 4,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 1,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
}]

test('at 390px a missing-barcode row puts a compact 44px action beside the name, and Undo clears it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const marks: boolean[] = []
  await installMocks(page, {
    role: 'owner',
    connectionState: 'connected',
    inventory: beefInventory,
    statuses: () => (marks.at(-1) === true ? [] : [noBarcodeRow]),
  })
  await page.route('**/api/products/prod-beef', async (route) => {
    if (route.request().method() === 'PUT') {
      marks.push((route.request().postDataJSON() as { noBarcode: boolean }).noBarcode)
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'prod-beef', name: 'Ground beef', category: 'Meat' }) })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'prod-beef', name: 'Ground beef', category: 'Meat', unitOfMeasure: 'bags', createdAt: '2026-01-01T00:00:00Z', noBarcode: false }),
    })
  })
  await page.goto('/shopping')
  const section = page.getByRole('region', { name: /Needs attention/ })
  const row = section.getByRole('listitem').filter({ hasText: 'Ground beef' })
  const action = row.getByRole('button', { name: "Ground beef doesn't have a barcode" })
  await expect(action).toBeVisible()

  const name = await row.getByText('Ground beef', { exact: true }).boundingBox()
  const box = await action.boundingBox()
  expect(name).not.toBeNull()
  expect(box).not.toBeNull()
  // Same line as the name, at the row's right, and not stretched across the row.
  expect(Math.abs((box!.y + box!.height / 2) - (name!.y + name!.height / 2))).toBeLessThan(12)
  expect(box!.x).toBeGreaterThan(name!.x + name!.width)
  expect(box!.width).toBeLessThan(390 / 2)
  expect(box!.height).toBeGreaterThanOrEqual(43.5)
  expect(await row.evaluate((li) => getComputedStyle(li).listStyleType)).toBe('none')

  await action.click()
  await expect(page.getByRole('heading', { name: /Needs attention/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(section.getByRole('listitem').filter({ hasText: 'Ground beef' })).toBeVisible()
  expect(marks).toEqual([true, false])
})
