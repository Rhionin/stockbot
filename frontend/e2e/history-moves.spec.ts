import { expect, test } from '@playwright/test'
import { createKnownProduct, inventoryRow } from './helpers'

test('History lists moves and picks up stock changes made from the item pane', async ({ page, request }) => {
  const barcode = '410000000001'
  const name = 'E2E History Oats'
  await createKnownProduct(request, { barcode, name, category: 'Dry goods', unitOfMeasure: 'box' })
  const scan = await request.post('/api/scans', { data: { barcode, direction: 'stock_in', userId: 'user-1' } })
  expect(scan.ok()).toBe(true)
  const { id } = await scan.json() as { id: string }
  expect((await request.post(`/api/scans/${id}/commit`, { data: {} })).ok()).toBe(true)

  const moves = page.getByRole('listitem').filter({ has: page.getByRole('link', { name }) })

  await page.goto('/')
  await page.getByRole('link', { name: 'History', exact: true }).click()
  await expect(moves).toHaveCount(1)
  await expect(page.getByLabel('Loading history')).toHaveCount(0)
  await expect(page.getByText('Unable to load history.')).toHaveCount(0)

  await page.getByRole('link', { name: 'Inventory', exact: true }).click()
  await inventoryRow(page, name).getByRole('link', { name: `Details for ${name}` }).click()
  const pane = page.getByRole('dialog', { name })
  await pane.getByRole('button', { name: 'Stock in' }).click()
  await expect(pane.getByText('2 box')).toBeVisible()
  await pane.getByRole('button', { name: 'Stock out' }).click()
  await expect(pane.getByText('1 box')).toBeVisible()

  await page.getByRole('link', { name: 'History', exact: true }).click()
  await expect(moves).toHaveCount(3)
})
