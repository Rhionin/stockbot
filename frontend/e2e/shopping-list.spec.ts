import { expect, test } from '@playwright/test'
import { commitSelectedScan, createKnownProduct, inventoryRow, resetSharedState, resetToStockIn, scanBarcode, setScannerMode } from './helpers'

const barcode = '210000000004'
const productName = 'E2E Shopping Rice'

test.beforeEach(async ({ request }) => {
  await resetSharedState(request)
})

test.afterEach(async ({ request }) => {
  await resetSharedState(request)
})

test('inventory gap is derived, has no purchase button, and leaves inventory unchanged', async ({ page, request }) => {
  await createKnownProduct(request, {
    barcode,
    name: productName,
    category: 'Dry goods',
    unitOfMeasure: 'bag',
  })
  await page.goto('/')
  await resetToStockIn(page)
  await commitSelectedScan(page, await scanBarcode(page, barcode), '2032-04-10')
  await commitSelectedScan(page, await scanBarcode(page, barcode), '2032-08-20')

  // Opening is one household snapshot. Another spec may already have finished
  // it. Read the settings response the inventory page loads, instead of
  // sampling the banner once before it paints.
  const supplySettings = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname === '/api/settings/supply' && response.request().method() === 'GET' && response.ok()
  })
  await page.getByRole('link', { name: 'Inventory' }).click()
  const riceRow = inventoryRow(page, productName)
  await expect(riceRow.getByText('2 bags', { exact: true })).toBeVisible()
  const settings = await supplySettings.then((response) => response.json() as Promise<{ opening?: boolean }>)
  if (settings.opening === true) {
    await page.getByRole('button', { name: 'This scan is complete' }).click()
    await expect(page.getByRole('alert', { name: 'Opening inventory' })).toBeHidden()
  }

  // After the snapshot, using one bag is consumption. The list replaces it.
  await page.getByRole('link', { name: 'Scan Queue' }).click()
  await setScannerMode(page, 'stock_out')
  await commitSelectedScan(page, await scanBarcode(page, barcode))

  // The stock-out coalescer may stage the derived line before this page's GET.
  // Wait until that load finishes, then update the list.
  await page.getByRole('link', { name: 'Shopping List' }).click()
  await expect(page.getByRole('heading', { name: 'Shopping list' })).toBeVisible()
  await expect(page.getByLabel('Loading shopping plan')).toBeHidden()
  const fillList = page.getByRole('button', { name: 'Update the list' })
  await expect(fillList).toBeEnabled()
  await fillList.click()

  const derivedRow = page
    .getByRole('group')
    .filter({ hasText: productName })
  await expect(derivedRow.getByRole('textbox', { name: `Amount for ${productName}` })).toHaveValue('1')
  await expect(derivedRow.getByText('replacing 1 you used')).toBeVisible()
  await expect(derivedRow.getByText('Derived', { exact: true })).toHaveCount(0)

  // Lines are never ticked off: there is no purchase button, and the list
  // does not change on-hand inventory.
  await expect(page.getByRole('button', { name: /purchased/ })).toHaveCount(0)

  // On-hand inventory is unchanged (still 1 bag).
  await page.getByRole('link', { name: 'Inventory' }).click()
  await expect(inventoryRow(page, productName).getByText('1 bag', { exact: true })).toBeVisible()
})
