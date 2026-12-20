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

  const cardBox = await scanCard.boundingBox()
  expect(cardBox).not.toBeNull()
  const painted = await line.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return {
      right: range.getBoundingClientRect().right,
      lines: range.getClientRects().length,
      viewport: window.innerWidth,
    }
  })
  expect(painted.lines).toBeGreaterThan(1)
  expect(painted.right).toBeLessThanOrEqual(cardBox!.x + cardBox!.width)
  expect(painted.right).toBeLessThanOrEqual(painted.viewport)
})
