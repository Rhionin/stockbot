import { expect, test, type Locator, type Page } from '@playwright/test'
import { axeScan, resetSharedState } from './helpers'

const MIN_TARGET = 44

async function expectTouchTarget(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.width).toBeGreaterThanOrEqual(MIN_TARGET - 0.5)
  expect(box!.height).toBeGreaterThanOrEqual(MIN_TARGET - 0.5)
}

const barcode = '240000000024'

const makeJpeg = async (page: Page, size: number): Promise<Buffer> => {
  const dataUrl = await page.evaluate((side) => {
    const canvas = document.createElement('canvas')
    canvas.width = side
    canvas.height = side
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('no canvas')
    context.fillStyle = '#3a7'
    context.fillRect(0, 0, side, side)
    return canvas.toDataURL('image/jpeg', 0.8)
  }, size)
  return Buffer.from(dataUrl.split(',')[1] ?? '', 'base64')
}

for (const width of [390, 1280]) {
  test(`send a product and photo to Open Food Facts at ${width}px`, async ({ page, request }) => {
    await resetSharedState(request)
    const created = await request.post('/api/products', {
      data: { name: 'E2E Sheet Product', category: 'Pantry', unitOfMeasure: 'unit', barcode },
    })
    expect(created.ok()).toBe(true)
    const products = await (await request.get('/api/products')).json() as { id: string; name: string }[]
    const product = products.find((entry) => entry.name === 'E2E Sheet Product')
    if (!product) throw new Error('product missing')
    expect((await request.post('/api/products/overrides', { data: { barcode, productId: product.id } })).ok()).toBe(true)
    const item = await (await request.post(`/api/products/${product.id}/item`)).json() as { itemId: string }
    expect((await request.post(`/api/inventory/${item.itemId}/instances`, { data: {} })).ok()).toBe(true)

    const sent: string[] = []
    await page.route('https://world.openfoodfacts.org/cgi/**', async (route) => {
      const url = route.request().url()
      sent.push(url.split('/').pop() ?? '')
      const body = url.endsWith('product_image_upload.pl') ? { status: 'status ok' } : { status: 1 }
      await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(body) })
    })
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/settings')
    await page.getByLabel(/^Username/).fill('ada')
    await page.getByLabel(/^Password/).fill('correct-horse-battery')
    await page.getByRole('button', { name: 'Link account' }).click()
    await expect(page.getByText('Linked as ada')).toBeVisible()
    sent.length = 0
    await page.goto(`/inventory?item=${item.itemId}`)

    const addIt = page.getByRole('button', { name: 'Add it', exact: true })
    await expectTouchTarget(addIt)
    await addIt.click()
    const dialog = page.getByRole('dialog', { name: 'Add to Open Food Facts' })
    await expect(dialog.getByLabel('Product name')).toHaveValue('E2E Sheet Product')
    await dialog.getByLabel('Front photo file').setInputFiles({ name: 'front.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page, 800) })
    const crop = page.getByRole('dialog', { name: 'Crop photo' })
    await expect(crop.getByRole('group', { name: 'Crop area' })).toBeVisible()
    for (const name of ['Top-left corner', 'Bottom-right corner', 'Rotate', 'Cancel', 'Use photo']) {
      await expectTouchTarget(crop.getByRole('button', { name }))
    }
    const cropResults = await axeScan(page).analyze()
    expect(cropResults.violations).toEqual([])
    await crop.getByRole('button', { name: 'Rotate' }).click()
    await crop.getByRole('button', { name: 'Use photo' }).click()
    await expect(dialog.getByAltText('Front photo')).toBeVisible()

    await expectTouchTarget(dialog.getByRole('button', { name: 'Replace: Front' }))
    await expectTouchTarget(dialog.getByRole('button', { name: 'Remove: Front' }))
    await expectTouchTarget(dialog.getByRole('button', { name: 'Add photo: Ingredients' }))
    await expectTouchTarget(dialog.getByRole('button', { name: 'Send to Open Food Facts' }))

    const results = await axeScan(page).analyze()
    expect(results.violations).toEqual([])

    await dialog.getByRole('button', { name: 'Send to Open Food Facts' }).click()
    await expect(dialog.getByText('Added to Open Food Facts. Thanks!')).toBeVisible()
    expect(sent).toEqual(['product_jqm2.pl', 'product_image_upload.pl'])
  })
}
