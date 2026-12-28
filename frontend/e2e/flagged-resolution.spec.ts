import { expect, test } from '@playwright/test'
import { resetToStockIn, scanBarcode } from './helpers'

const barcode = '210000000002'
const productName = 'E2E Resolved Beans'

test('unknown barcode is named and added in one tap', async ({ page }) => {
  await page.goto('/')
  await resetToStockIn(page)

  const scanCard = await scanBarcode(page, barcode)
  const row = scanCard.getByRole('region', { name: 'What is it?' })
  await expect(row).toBeVisible()
  await expect(scanCard.getByRole('button', { name: "It's an item I already have" })).toHaveCount(0)
  await row.getByRole('textbox', { name: 'Product name' }).fill(productName)
  await row.getByRole('button', { name: 'Save and add 1' }).click()

  await expect(page.locator("[data-ui~='restock-toast']").filter({ hasText: `Added ${productName}.` })).toBeVisible()
  await expect(page.getByRole('article', { name: `Scan ${barcode}`, exact: true })).toHaveCount(0)
})
