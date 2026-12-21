import { expect, test, type APIRequestContext } from '@playwright/test'
import { resetSharedState } from './helpers'

const longName = 'Extra long chunky tomato basil soup with roasted garlic and a name that never ends'

async function stock(
  request: APIRequestContext,
  input: { name: string; unitOfMeasure: string; barcode: string; netAmount?: number; netUnit?: string },
  expiresAt?: string,
) {
  const created = await request.post('/api/products', { data: { category: 'Pantry', ...input } })
  expect(created.ok()).toBe(true)
  const products = await (await request.get('/api/products')).json() as { id: string; name: string }[]
  const product = products.find((entry) => entry.name === input.name)
  if (!product) throw new Error(`missing ${input.name}`)
  const ensured = await request.post(`/api/products/${product.id}/item`)
  expect(ensured.ok()).toBe(true)
  const { itemId } = await ensured.json() as { itemId: string }
  const added = await request.post(`/api/inventory/${itemId}/instances`, { data: expiresAt ? { expiresAt } : {} })
  expect(added.ok()).toBe(true)
}

test.describe.serial('inventory rows', () => {
  test.beforeAll(async ({ request }) => {
    await resetSharedState(request)
    expect((await request.post('/api/onboarding/complete')).ok()).toBe(true)
    await stock(request, { name: longName, unitOfMeasure: 'can', barcode: '240000000001', netAmount: 15, netUnit: 'oz' })
    await stock(request, { name: 'Plain rice', unitOfMeasure: 'unit', barcode: '240000000002' })
    const soon = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString()
    await stock(request, { name: 'Expiring yogurt', unitOfMeasure: 'cup', barcode: '240000000003' }, soon)
  })

  test.afterAll(async ({ request }) => {
    await resetSharedState(request)
  })

  for (const width of [390, 1280]) {
    test(`a long name, an empty note and an expiry warning keep one row height (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/inventory')
      const row = (name: string) => page.getByRole('article').filter({ has: page.getByRole('heading', { name }) })
      const long = row(longName)
      const plain = row('Plain rice')
      const expiring = row('Expiring yogurt')
      await expect(long).toBeVisible()
      await expect(plain).toBeVisible()
      await expect(expiring.getByTestId('shelf-note')).toHaveText('1 near expiry')
      await expect(expiring.getByTestId('shelf-note')).toHaveClass(/is-warn/)
      await expect(long.getByTestId('shelf-note')).toHaveText('15 oz can')
      await expect(plain.getByTestId('shelf-note')).toHaveText('')

      const heights = await Promise.all([long, plain, expiring].map(async (entry) => (await entry.boundingBox())?.height ?? 0))
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44)
      expect(Math.max(...heights) - Math.min(...heights), JSON.stringify(heights)).toBeLessThanOrEqual(0.5)

      // The empty note still holds its line, so the name sits where it does in the other rows.
      const notes = await Promise.all([long, plain, expiring].map(async (entry) => (await entry.getByTestId('shelf-note').boundingBox())?.height ?? 0))
      expect(Math.min(...notes)).toBeGreaterThan(0)
      expect(Math.max(...notes) - Math.min(...notes)).toBeLessThanOrEqual(0.5)

      const name = long.getByRole('heading', { level: 2 })
      await expect(name).toHaveAttribute('title', longName)
      const clipped = await name.evaluate((element) => ({
        overflow: element.scrollWidth > element.clientWidth,
        whiteSpace: getComputedStyle(element).whiteSpace,
        textOverflow: getComputedStyle(element).textOverflow,
      }))
      expect(clipped).toEqual({ overflow: true, whiteSpace: 'nowrap', textOverflow: 'ellipsis' })
      const nameHeights = await Promise.all([long, plain].map(async (entry) => (await entry.getByRole('heading', { level: 2 }).boundingBox())?.height ?? 0))
      expect(Math.max(...nameHeights) - Math.min(...nameHeights)).toBeLessThanOrEqual(0.5)
      await expect(long.getByRole('link', { name: `Details for ${longName}` })).toBeVisible()
    })
  }
})
