import { expect, test } from '@playwright/test'
import { axeScan, resetSharedState } from './helpers'

const barcode = '240000000017'

for (const width of [390, 1280]) {
  test(`item pane offers Open Food Facts at ${width}px`, async ({ page, request }) => {
    await resetSharedState(request)
    const created = await request.post('/api/products', {
      data: { name: 'E2E Typed Product', category: 'Pantry', unitOfMeasure: 'unit', barcode },
    })
    expect(created.ok()).toBe(true)
    const products = await (await request.get('/api/products')).json() as { id: string; name: string }[]
    const product = products.find((entry) => entry.name === 'E2E Typed Product')
    if (!product) throw new Error('product missing')
    expect((await request.post('/api/products/overrides', { data: { barcode, productId: product.id } })).ok()).toBe(true)
    const item = await (await request.post(`/api/products/${product.id}/item`)).json() as { itemId: string }
    expect((await request.post(`/api/inventory/${item.itemId}/instances`, { data: {} })).ok()).toBe(true)

    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/inventory?item=${item.itemId}`)

    await expect(page.getByText('Not in Open Food Facts yet. Adding it helps everyone who scans it.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Add it on Open Food Facts ↗' }))
      .toHaveAttribute('href', `https://world.openfoodfacts.org/product/${barcode}`)
    await expect(page.getByRole('button', { name: 'Copy barcode' })).toBeVisible()
    await expect(page.getByText("Opens world.openfoodfacts.org. You'll sign in there.")).toBeVisible()

    const results = await axeScan(page).analyze()
    expect(results.violations).toEqual([])
    await expect(page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).resolves.toBe(true)
  })
}
