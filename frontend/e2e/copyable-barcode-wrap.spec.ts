import { expect, test } from '@playwright/test'
import { createKnownProduct, resetToStockIn, scanBarcode } from './helpers'

const barcode = '210000000091'

test('a very long barcode wraps inside a phone-width scan card', async ({ page, request }) => {
  await createKnownProduct(request, {
    barcode,
    name: 'E2E Barcode Wrap Milk',
    category: 'Dairy',
    unitOfMeasure: 'carton',
  })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/')
  await resetToStockIn(page)
  const scanCard = await scanBarcode(page, barcode)
  await expect(scanCard.getByText(`Barcode: ${barcode}`)).toBeVisible()
  const line = scanCard.locator("[data-ui~='copyable-barcode']")

  await line.evaluate((el) => {
    el.textContent = `Barcode: ${'8'.repeat(120)}`
  })

  const overflow = await line.evaluate((el) => ({
    own: el.scrollWidth - el.clientWidth,
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))
  expect(overflow.own).toBeLessThanOrEqual(0)
  expect(overflow.page).toBeLessThanOrEqual(0)
})
