import { expect, test, type Page } from '@playwright/test'
import { holdRoute } from './helpers'
import { install, resetStage, stage } from './householdStageFixtures'

type FakeStore = { id: string, name: string, kind: string, position: number, linkedProvider: string | null }

// Serves /api/stores from a list this test owns; POST adds to it and is counted.
async function routeStores(page: Page, names: string[]) {
  const stores: FakeStore[] = names.map((name, index) => ({ id: `s${index}`, name, kind: 'physical', position: index, linkedProvider: null }))
  const posts: string[] = []
  await page.route('**/api/stores', async (route) => {
    const method = route.request().method()
    if (method === 'POST') {
      const { name } = route.request().postDataJSON() as { name: string }
      posts.push(name)
      const created = { id: `s${stores.length}`, name, kind: 'physical', position: stores.length, linkedProvider: null }
      stores.push(created)
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ stores, defaultStoreId: null, lookupsEnabled: false, canConnect: false }),
    })
  })
  return posts
}

async function openHousehold(page: Page, width: number, height: number) {
  resetStage()
  stage.kind = 'account'
  stage.role = 'owner'
  await install(page)
  await page.setViewportSize({ width, height })
}

test('a double tap on Add store shows the pending state and sends one request', async ({ page }) => {
  await openHousehold(page, 390, 844)
  const posts = await routeStores(page, ['Aldi', 'Bashas'])
  const held = await holdRoute(page, '**/api/stores', { method: 'POST', forward: (route) => route.fallback() })
  await page.goto('/household')

  const stores = page.getByRole('region', { name: 'Stores' })
  await expect(stores.getByRole('group', { name: 'Bashas' })).toBeVisible()
  await stores.getByRole('textbox', { name: 'Add a store' }).fill('Costco')
  const add = stores.getByRole('button', { name: 'Add store' })
  const before = await add.boundingBox()
  await add.dblclick()
  await held.seen

  await expect(add).toHaveAttribute('data-loading')
  await expect(stores.getByRole('button', { name: 'Move Aldi down' })).toBeDisabled()
  await expect(stores.getByRole('textbox', { name: 'Add a store' })).toHaveValue('Costco')
  // The page may scroll on the click, so compare the button's size: the spinner must not resize it.
  const after = await add.boundingBox()
  expect({ width: after?.width, height: after?.height }).toEqual({ width: before?.width, height: before?.height })

  held.release()
  await expect(stores.getByRole('group', { name: 'Costco' })).toBeVisible()
  await expect(add).not.toHaveAttribute('data-loading')
  expect(posts).toEqual(['Costco'])
})

for (const [width, height] of [[390, 844], [320, 700]] as const) {
  test(`a failed Add shows its error on screen beside the button at ${width}px`, async ({ page }) => {
    await openHousehold(page, width, height)
    await routeStores(page, ['Aldi', 'Bashas', 'Costco'])
    await page.route('**/api/stores', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'That store name is already taken.', code: 'invalid_input' }),
      })
    })
    await page.goto('/household')

    const stores = page.getByRole('region', { name: 'Stores' })
    await expect(stores.getByRole('group', { name: 'Costco' })).toBeVisible()
    await stores.getByRole('textbox', { name: 'Add a store' }).fill('Aldi')
    await stores.getByRole('button', { name: 'Add store' }).click()

    const alert = stores.getByRole('alert')
    await expect(alert).toHaveText('That store name is already taken.')
    await expect(alert).toBeInViewport({ ratio: 1 })
    await expect(stores.getByRole('textbox', { name: 'Add a store' })).toHaveValue('Aldi')
  })
}
