import { expect, test, type Locator, type Page } from '@playwright/test'
import { install, resetStage, stage } from './householdStageFixtures'

const PAGES = [
  { name: 'Scan Queue', path: '/' },
  { name: 'Inventory', path: '/inventory' },
  { name: 'Inventory categories', path: '/inventory?filter=categories' },
  { name: 'Shopping', path: '/shopping' },
  { name: 'History', path: '/history' },
  { name: 'Household', path: '/household' },
  { name: 'Settings', path: '/settings' },
] as const

// Controls that may stay under 44px, each with the reason.
const EXEMPT: { match: RegExp; reason: string }[] = [
  { match: /^Skip to/, reason: 'skip link, visible only on keyboard focus' },
]

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const item = {
  item: {
    id: 'rice',
    userId: 'user-1',
    productId: 'product-rice',
    product: { id: 'product-rice', name: 'Rice', category: 'Pantry', unitOfMeasure: 'boxes' },
    targetQuantity: 2,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: 1,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
}

const shoppingLine = {
  id: 'l-rice',
  itemId: 'rice',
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
}

// Seed every list so the controls under test are on screen; an empty page measures nothing.
async function seed(page: Page) {
  await page.route('**/api/inventory', (route) => route.fulfill(json([item])))
  await page.route('**/api/shopping-list**', (route) => {
    if (route.request().method() !== 'GET' || new URL(route.request().url()).pathname !== '/api/shopping-list') return route.fallback()
    return route.fulfill(json([shoppingLine]))
  })
  await page.route('**/api/settings/supply', (route) => route.fulfill(json({ months: 3, opening: true, wipePhrase: 'wipe' })))
  await page.route('**/api/restock', (route) => route.fulfill(json({
    household: { months: 3 },
    items: [],
    categories: [
      { id: 'c-pantry', name: 'Pantry', items: 12, ownTargets: 2, valueLabel: '3 months', sourceLabel: 'Household default' },
      { id: 'c-empty', name: 'Produce', items: 0, ownTargets: 0, valueLabel: '3 months', sourceLabel: 'Household default' },
    ],
  })))
}

// A control that only renders once the seeded data has loaded, per page.
const MARKER: Partial<Record<string, (page: Page) => Locator>> = {
  '/': (page) => page.getByRole('button', { name: 'This scan is complete' }),
  '/inventory': (page) => page.getByRole('button', { name: 'Select' }),
  '/inventory?filter=categories': (page) => page.getByRole('button', { name: /Show 1 empty category/ }),
  '/shopping': (page) => page.getByRole('main').getByText('Rice').first(),
  '/household': (page) => page.getByRole('radio', { name: 'Member' }),
}

async function undersized(page: Page) {
  return page.evaluate(() => {
    const out: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('button, a[href], [role="button"], [role="link"], [role="tab"], [role="radio"]')) {
      // A radio's tap target is its whole row, not the 19px circle.
      const box = (el.getAttribute('role') === 'radio' ? el.closest('[data-ui~="radio-row"]') ?? el : el).getBoundingClientRect()
      const style = getComputedStyle(el)
      if (box.width === 0 || box.height === 0 || style.visibility === 'hidden') continue
      if (el.closest('[aria-hidden="true"]')) continue
      // An inline link inside a sentence is sized by its text (WCAG 2.5.8 inline exception).
      if (style.display === 'inline') continue
      if (box.width < 43.5 || box.height < 43.5) {
        const label = el.getAttribute('aria-label') || el.innerText.trim() || el.tagName
        out.push(`${label}|${Math.round(box.width)}x${Math.round(box.height)}`)
      }
    }
    return out
  })
}

for (const { name, path } of PAGES) {
  test(`phone: every control on ${name} is at least 44px each way`, async ({ page }) => {
    resetStage()
    stage.kind = 'account'
    await page.setViewportSize({ width: 390, height: 844 })
    await install(page)
    await seed(page)
    await page.goto(path)
    await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible()
    await expect(MARKER[path]?.(page) ?? page.getByRole('main')).toBeVisible()
    await page.waitForLoadState('networkidle')
    const small = (await undersized(page)).filter((entry) => !EXEMPT.some((e) => e.match.test(entry)))
    expect(small).toEqual([])
  })
}

test('desktop: the member Remove button keeps its compact height', async ({ page }) => {
  resetStage()
  stage.kind = 'account'
  await page.setViewportSize({ width: 1280, height: 800 })
  await install(page)
  await page.goto('/household')
  const remove = page.getByRole('main').getByRole('button', { name: /^Remove/ }).first()
  await expect(remove).toBeVisible()
  expect((await remove.boundingBox())!.height).toBeLessThan(40)
})

test('phone at 320px: household controls stay 44px', async ({ page }) => {
  resetStage()
  stage.kind = 'account'
  await page.setViewportSize({ width: 320, height: 640 })
  await install(page)
  await page.goto('/household')
  await expect(page.getByRole('radio', { name: 'Member' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect((await undersized(page)).filter((entry) => !EXEMPT.some((e) => e.match.test(entry)))).toEqual([])
})
