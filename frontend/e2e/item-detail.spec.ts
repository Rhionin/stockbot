import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { axeScan, resetSharedState } from './helpers'

const artifactDir = process.env.STOCKBOT_ARTIFACT_DIR ?? '/opt/cursor/artifacts'

async function seedShelf(request: APIRequestContext) {
  const created: { name: string; itemId: string; productId: string }[] = []
  for (let index = 1; index <= 40; index += 1) {
    const name = index === 7
      ? 'Longnamewithoutspacesforthesheetwrapcheckatthreehundredtwentypixels'
      : `Synth detail ${String(index).padStart(2, '0')}`
    const barcode = String(230000000000 + index)
    const response = await request.post('/api/products', {
      data: { name, category: 'Pantry', unitOfMeasure: 'unit', barcode },
    })
    expect(response.ok()).toBe(true)
    const listed = await request.get('/api/products')
    const products = await listed.json() as { id: string; name: string }[]
    const product = products.find((entry) => entry.name === name)
    if (!product) throw new Error(`missing ${name}`)
    expect((await request.post('/api/products/overrides', { data: { barcode, productId: product.id } })).ok()).toBe(true)
    const ensured = await request.post(`/api/products/${product.id}/item`)
    expect(ensured.ok()).toBe(true)
    const item = await ensured.json() as { itemId: string }
    expect((await request.post(`/api/inventory/${item.itemId}/instances`, { data: {} })).ok()).toBe(true)
    created.push({ name, itemId: item.itemId, productId: product.id })
  }
  const loose = await request.post('/api/products', {
    data: { name: 'Unstocked group member', category: 'Pantry', unitOfMeasure: 'unit', barcode: '230000000099' },
  })
  expect(loose.ok()).toBe(true)
  const products = await (await request.get('/api/products')).json() as { id: string; name: string }[]
  const unstocked = products.find((entry) => entry.name === 'Unstocked group member')
  const stocked = created[0]
  if (!unstocked) throw new Error('unstocked product missing')
  const group = await request.post('/api/groups', {
    data: { name: 'Synth beans', productIds: [stocked.productId, unstocked.id] },
  })
  expect(group.ok()).toBe(true)
  return created
}

async function scroller(page: Page) {
  return page.getByRole('main')
}

async function scrollTop(page: Page) {
  return (await scroller(page)).evaluate((element) => element.scrollTop)
}

async function setScheme(page: Page, scheme: 'light' | 'dark') {
  await page.evaluate((value) => {
    window.localStorage.setItem('stockbot-color-scheme', value)
    document.documentElement.setAttribute('data-color-scheme', value)
  }, scheme)
  await page.reload()
}

test.describe.serial('item detail sheet and list view', () => {
  let items: { name: string; itemId: string; productId: string }[] = []

  test.beforeAll(async ({ request }) => {
    await resetSharedState(request)
    items = await seedShelf(request)
  })

  test.afterAll(async ({ request }) => {
    await resetSharedState(request)
  })

  test('spec overlay: restock modal clears app header at 1280 (modal path)', async ({ page }) => {
    const minTarget = 43.99
    const assertModalBelowHeader = async () => {
      const cleared = await page.evaluate(() => {
        const header = document.querySelector('.app-shell > .app-shell-header')
        const content = document.querySelector('[data-ui~="restock-target-editor"][data-ui~="modal"]')
        if (!(header instanceof HTMLElement) || !(content instanceof HTMLElement)) return false
        return content.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1
      })
      expect(cleared).toBe(true)
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`/inventory?item=${items[7].itemId}`)
    const sheet = page.getByRole('dialog', { name: 'Synth detail 08' })
    await expect(sheet).toBeVisible()
    await sheet.getByRole('button', { name: /Change|Set for this item/ }).click()
    await expect(page.getByRole('dialog', { name: /Restock target/ })).toBeVisible()
    await expect(page.locator('[data-ui~="restock-target-editor"][data-ui~="modal"]')).toBeVisible()
    await assertModalBelowHeader()
    const segment = page.getByRole('radio', { name: 'Months of supply' })
    await expect(segment).toBeVisible()
    const box = await segment.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.height).toBeGreaterThanOrEqual(minTarget)
  })

  for (const width of [320, 390] as const) {
    test(`spec overlay: child overlays targets and modal header clearance at ${width}`, async ({ page }) => {
    const minTarget = 43.99
    const assertDialogTargets = async (dialog: Locator, includeNumberSteppers = false) => {
      await expect(dialog).toBeVisible()
      const boxes = await dialog.evaluate((root, { includeNumberSteppers }) => {
        const controls = root.querySelectorAll(
          'button, input:not([type="hidden"]), [role="radio"], [data-ui~="modal-close"], [data-ui~="drawer-close"]',
        )
        return [...controls]
          .filter((element) => {
            if (element.getAttribute('aria-hidden') === 'true') return false
            if (!includeNumberSteppers && element.tagName === 'BUTTON') {
              const parent = element.closest('[data-ui~="number-input"]')
              if (parent && !element.matches('[data-ui~="modal-close"], [data-ui~="drawer-close"]')) return false
            }
            return true
          })
          .map((element) => {
            const box = element.getBoundingClientRect()
            const style = getComputedStyle(element)
            const label =
              element.getAttribute('aria-label')
              || element.getAttribute('name')
              || element.textContent.trim()
              || element.tagName
            const input = element instanceof HTMLInputElement
            return {
              label,
              height: box.height,
              width: box.width,
              input,
              visible:
                style.display !== 'none'
                && style.visibility !== 'hidden'
                && box.height > 0
                && box.width > 0,
            }
          })
          .filter((box) => box.visible)
          .map(({ label, height, width, input }) => ({ label, height, width, input }))
      }, { includeNumberSteppers })
      expect(boxes.length).toBeGreaterThan(0)
      for (const box of boxes) {
        expect(box.height, `${box.label} height`).toBeGreaterThanOrEqual(minTarget)
        if (!box.input) {
          expect(box.width, `${box.label} width`).toBeGreaterThanOrEqual(minTarget)
        }
      }
    }
    const assertModalBelowHeader = async () => {
      const cleared = await page.evaluate(() => {
        const header = document.querySelector('.app-shell > .app-shell-header')
        const content =
          document.querySelector('[data-ui~="restock-target-editor"][data-ui~="modal"]')
          ?? document.querySelector('[data-ui~="restock-target-editor"][data-ui~="drawer"]')
        if (!(header instanceof HTMLElement) || !(content instanceof HTMLElement)) return false
        return content.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1
      })
      expect(cleared).toBe(true)
    }

    await page.setViewportSize({ width, height: width === 320 ? 700 : 844 })
    await page.goto(`/inventory?item=${items[7].itemId}`)
    const sheet = page.getByRole('dialog', { name: 'Synth detail 08' })
    await expect(sheet).toBeVisible()
    await sheet.getByRole('button', { name: /Change|Set for this item/ }).click()
    await expect(page.getByRole('dialog', { name: /Restock target/ })).toBeVisible()
    await assertModalBelowHeader()
    const editorDialog = page.getByRole('dialog', { name: /Restock target/ })
    await assertDialogTargets(editorDialog, true)
    await page.keyboard.press('Escape')
    await expect(editorDialog).toHaveCount(0)

    await sheet.getByRole('button', { name: 'Edit categories and group', exact: true }).click()
    await sheet.getByRole('button', { name: 'Add to a group…' }).click()
    const groupDialog = page.locator('[data-ui~="inventory-child-overlay"][role="dialog"]')
    await assertDialogTargets(groupDialog)
  })
  }

  test('spec 26/z-index: Inventory nav tab resets list at 390 after shrinking the sheet', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/inventory')
    await page.getByLabel('Search products or groups').fill('detail')
    await page.getByRole('link', { name: 'Details for Synth detail 03' }).click()
    await expect(page.getByRole('dialog', { name: 'Synth detail 03' })).toBeVisible()
    await page.getByRole('button', { name: 'Shrink details' }).click()
    const tab = page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Inventory' })
    await expect(tab).toBeVisible()
    await tab.click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByLabel('Search products or groups')).toHaveValue('')
    expect(await scrollTop(page)).toBe(0)
  })

  test('spec R16: deep link Back stays on inventory and closes the sheet', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`/inventory?filter=low&item=${items[2].itemId}`)
    await expect(page.getByRole('dialog', { name: 'Synth detail 03' })).toBeVisible()
    await expect.poll(() => page.evaluate(() => (window.history.state as { usr?: { seeded?: boolean } } | null)?.usr?.seeded)).toBe(true)
    const length = await page.evaluate(() => window.history.length)
    await page.reload()
    await expect(page.getByRole('dialog', { name: 'Synth detail 03' })).toBeVisible()
    expect(await page.evaluate(() => window.history.length)).toBe(length)
    await page.goBack()
    await expect(page).toHaveURL('/inventory?filter=low')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => window.history.length)).toBe(length)
    await page.goForward()
    await expect(page.getByRole('dialog', { name: 'Synth detail 03' })).toBeVisible()
  })

  test('a direct link expands the group containing the item', async ({ page }) => {
    await page.goto(`/inventory?item=${items[0].itemId}`)
    await expect(page.getByRole('dialog', { name: 'Synth detail 01' })).toBeVisible()
    const group = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Synth beans' }) })
    const toggle = group.getByRole('button', { name: 'Collapse Synth beans' })
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(group.getByRole('link', { name: 'Details for Synth detail 01', includeHidden: true })).toBeAttached()
    await page.reload()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })

  test('a household history product opens in place and Back returns to history', async ({ page }) => {
    await page.goto('/history')
    await page.getByRole('link', { name: 'Synth detail 04', exact: true }).first().click()
    await expect(page).toHaveURL(/\/history\?item=/)
    await expect(page.getByRole('dialog', { name: 'Synth detail 04' })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL('/history')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('tapping the body of an inventory or history row opens its item', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/inventory')
    const row = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Synth detail 02' }) })
    await row.getByText('1 unit', { exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Synth detail 02' })).toBeVisible()
    await page.goBack()
    await page.goto('/history')
    const move = page.getByRole('listitem').filter({ hasText: 'Synth detail 02' }).first()
    await move.getByText('Stocked in', { exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Synth detail 02' })).toBeVisible()
  })

  test('opens the item pane at the top of the mobile viewport each time', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/inventory')
    const link = page.getByRole('link', { name: `Details for ${items[1].name}` })
    await link.click()
    const pane = page.getByRole('dialog', { name: items[1].name })
    await expect(pane).toBeVisible()
    const first = await pane.boundingBox()
    expect(first!.y).toBe(0)
    expect(first!.height).toBe(844)
    await pane.getByRole('button', { name: 'Shrink details' }).click()
    await expect(pane.getByRole('button', { name: 'Expand details' })).toBeVisible()
    await pane.getByRole('button', { name: 'Close' }).click()
    await link.click()
    await expect(pane.getByRole('button', { name: 'Shrink details' })).toBeVisible()
    const reopened = await pane.boundingBox()
    expect(reopened!.y).toBe(0)
    expect(reopened!.height).toBe(844)
  })

  test('shows inventory details immediately and replaces them with fresh detail data', async ({ page }) => {
    const image = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="100" height="100"%3E%3Crect width="100" height="100" fill="orange"/%3E%3C/svg%3E'
    await page.route('**/api/inventory', async (route) => {
      const response = await route.fetch()
      const list = await response.json() as { item: { id: string; product: { imageUrl?: string; externalSource?: string } } }[]
      for (const entry of list) {
        if (entry.item.id === items[1].itemId) {
          entry.item.product.imageUrl = image
          entry.item.product.externalSource = 'openfoodfacts'
        }
      }
      await route.fulfill({ response, json: list })
    })
    await page.route(`**/api/products/${items[1].productId}`, async (route) => {
      const response = await route.fetch()
      const product = await response.json() as { imageUrl?: string; externalSource?: string }
      product.imageUrl = image
      product.externalSource = 'openfoodfacts'
      await route.fulfill({ response, json: product })
    })
    let release: () => void = () => {}
    let removed = false
    let pending = new Promise<void>((resolve) => { release = resolve })
    await page.route(`**/api/items/${items[1].itemId}/history`, async (route) => {
      await pending
      if (removed) {
        await route.fulfill({ status: 404, json: { error: 'Not found' } })
        return
      }
      const response = await route.fetch()
      const history = await response.json() as { onHand: number }
      history.onHand = 5
      await route.fulfill({ response, json: history })
    })
    await page.goto('/inventory')
    const row = page.getByRole('article').filter({ has: page.getByRole('heading', { name: items[1].name }) })
    const photoName = { name: items[1].name, exact: true }
    await expect.poll(() => row.getByRole('img', photoName).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    for (let i = 0; i < 2; i += 1) {
      await row.getByRole('link', { name: `Details for ${items[1].name}` }).click()
      const pane = page.getByRole('dialog')
      await expect(pane).toHaveAccessibleName(items[1].name)
      const photo = pane.getByRole('img', photoName)
      await expect(photo).toHaveAttribute('src', image)
      await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
      const qualifier = pane.getByText('Pantry', { exact: true }).first()
      const stock = pane.getByRole('region', { name: 'Stock', exact: true })
      await expect(qualifier).toBeVisible()
      await expect(stock.getByText('1 unit', { exact: true })).toBeVisible()
      await expect(pane.getByRole('button', { name: 'Stock in' })).toBeDisabled()
      await expect(pane.getByRole('status').filter({ hasText: 'Loading item details…' })).toBeVisible()
      await expect(pane.getByRole('heading', { name: 'History' })).toHaveCount(0)
      const stable = photo.or(qualifier).or(stock)
      const positions = await stable.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top))
      release()
      if (removed) {
        await expect(pane.getByText('This product is no longer in your inventory.')).toBeVisible()
        await expect(stock.getByText(/\d unit/)).toHaveCount(0)
      } else {
        await expect(stock.getByText('5 units', { exact: true })).toBeVisible()
        await expect(pane.getByRole('button', { name: 'Stock in' })).toBeEnabled()
        await expect(photo).toHaveAttribute('src', image)
        await expect(pane.getByRole('status').filter({ hasText: 'Loading item details…' })).toHaveCount(0)
        const loadedPositions = await stable.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top))
        expect(loadedPositions).toEqual(positions)
        await expect(pane.getByText('Open Food Facts', { exact: true })).toHaveCount(0)
      }
      await pane.getByRole('button', { name: 'Close' }).click()
      removed = true
      pending = new Promise<void>((resolve) => { release = resolve })
    }
  })

  test('a decoded detail photo is visible even before its load event is handled', async ({ page }) => {
    const image = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="100" height="100"%3E%3Crect width="100" height="100" fill="orange"/%3E%3C/svg%3E'
    await page.route('**/api/inventory', async (route) => {
      const response = await route.fetch()
      const list = await response.json() as { item: { id: string; product: { imageUrl?: string } } }[]
      for (const entry of list) {
        if (entry.item.id === items[1].itemId) entry.item.product.imageUrl = image
      }
      await route.fulfill({ response, json: list })
    })
    await page.route(`**/api/products/${items[1].productId}`, async (route) => {
      const response = await route.fetch()
      const product = await response.json() as { imageUrl?: string }
      product.imageUrl = image
      await route.fulfill({ response, json: product })
    })
    await page.addInitScript(() => {
      document.addEventListener('load', (event) => {
        if (event.target instanceof HTMLImageElement && event.target.closest('[role="dialog"]')) {
          event.stopImmediatePropagation()
        }
      }, true)
    })
    await page.goto('/inventory')
    const row = page.getByRole('article').filter({ has: page.getByRole('heading', { name: items[1].name }) })
    const photoName = { name: items[1].name, exact: true }
    const thumbnail = row.getByRole('img', photoName)
    await expect.poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    for (let i = 0; i < 2; i += 1) {
      await row.getByRole('link', { name: `Details for ${items[1].name}` }).click()
      const pane = page.getByRole('dialog', { name: items[1].name })
      const photo = pane.getByRole('img', photoName)
      await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
      // The skeleton is aria-hidden and has no text, so a test id is the only handle.
      const skeleton = pane.getByTestId('photo-skeleton')
      await expect(skeleton).toBeAttached()
      await expect(photo).toHaveCSS('opacity', '1')
      expect(await photo.evaluate((img) => Number(getComputedStyle(img).zIndex))).toBeGreaterThan(
        await skeleton.evaluate((skeleton) => Number(getComputedStyle(skeleton).zIndex)),
      )
      await expect(photo).toHaveAttribute('loading', 'eager')
      await pane.getByRole('button', { name: 'Close' }).click()
    }
  })

  test('real product photos stay thumbnail sized, and the row keeps its photo while a pane is open', async ({ page }) => {
    const portrait = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="320" height="640"%3E%3Crect width="320" height="640" fill="orange"/%3E%3C/svg%3E'
    const landscape = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="640" height="320"%3E%3Crect width="640" height="320" fill="teal"/%3E%3C/svg%3E'
    await page.route('**/api/inventory', async (route) => {
      const response = await route.fetch()
      const list = await response.json() as { item: { id: string; product: { imageUrl?: string } } }[]
      for (const entry of list) {
        if (entry.item.id === items[1].itemId) entry.item.product.imageUrl = portrait
        if (entry.item.id === items[2].itemId) entry.item.product.imageUrl = landscape
      }
      await route.fulfill({ response, json: list })
    })
    await page.route(`**/api/products/${items[1].productId}`, async (route) => {
      const response = await route.fetch()
      const product = await response.json() as { imageUrl?: string }
      product.imageUrl = portrait
      await route.fulfill({ response, json: product })
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/inventory')
    const first = page.getByRole('article').filter({ has: page.getByRole('heading', { name: items[1].name }) })
    const second = page.getByRole('article').filter({ has: page.getByRole('heading', { name: items[2].name }) })
    const firstPhoto = first.getByRole('img', { name: items[1].name, exact: true })
    const secondPhoto = second.getByRole('img', { name: items[2].name, exact: true })
    await expect(firstPhoto).toBeVisible()
    await expect(secondPhoto).toBeVisible()
    const expectThumbnail = async (photo: Locator) => {
      await expect(photo).toBeVisible()
      const box = await photo.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.width).toBeLessThanOrEqual(52)
      expect(box!.height).toBeLessThanOrEqual(52)
    }
    for (const photo of [firstPhoto, secondPhoto]) await expectThumbnail(photo)
    await first.getByRole('link', { name: `Details for ${items[1].name}` }).click()
    const pane = page.getByRole('dialog', { name: items[1].name })
    await expect(pane.getByRole('img', { name: items[1].name, exact: true })).toBeVisible()
    // The selected row keeps its layout: its photo stays, still thumbnail sized.
    await expectThumbnail(firstPhoto)
    if (process.env.STOCKBOT_ARTIFACT_DIR) await page.screenshot({ path: `${artifactDir}/item-photo-layout-phone.png` })
    await pane.getByRole('button', { name: 'Close' }).click()
    await expect(firstPhoto).toBeVisible()
    await page.setViewportSize({ width: 1280, height: 800 })
    await first.getByRole('link', { name: `Details for ${items[1].name}` }).click()
    await expect(pane.getByRole('img', { name: items[1].name, exact: true })).toBeVisible()
    await expectThumbnail(firstPhoto)
    await pane.getByRole('button', { name: 'Close' }).click()
    await expect(firstPhoto).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    await setScheme(page, 'dark')
    await first.getByRole('link', { name: `Details for ${items[1].name}` }).click()
    await expect(pane.getByRole('img', { name: items[1].name, exact: true })).toBeVisible()
    await expectThumbnail(firstPhoto)
    if (process.env.STOCKBOT_ARTIFACT_DIR) await page.screenshot({ path: `${artifactDir}/item-photo-layout-phone-dark.png` })
    await expect(pane.getByRole('status').filter({ hasText: 'Loading item details…' })).toHaveCount(0)
    await page.unrouteAll({ behavior: 'wait' })
  })

  test('the dimmed inventory remains interactive while a pane is open', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await page.getByRole('link', { name: 'Details for Synth detail 03' }).click()
    await expect(page.getByRole('dialog', { name: 'Synth detail 03' })).toBeVisible()
    const length = await page.evaluate(() => window.history.length)
    await page.getByRole('link', { name: 'Details for Synth detail 04' }).click()
    await expect(page.getByRole('dialog', { name: 'Synth detail 04' })).toBeVisible()
    expect(await page.evaluate(() => window.history.length)).toBe(length)
    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('phone item view returns to inventory for another item', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/inventory')
    await page.getByRole('link', { name: 'Details for Synth detail 03' }).click()
    await expect(page.getByRole('dialog', { name: 'Synth detail 03' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Item navigation' })).toHaveCount(0)
    await page.getByRole('dialog', { name: 'Synth detail 03' }).getByRole('button', { name: 'Close' }).click()
    await page.getByRole('link', { name: 'Details for Synth detail 04' }).click()
    await expect(page.getByRole('dialog', { name: 'Synth detail 04' })).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('spec R16: deep link with restock editor closes child then sheet on successive Back', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`/inventory?item=${items[7].itemId}`)
    const sheet = page.getByRole('dialog', { name: 'Synth detail 08' })
    await expect(sheet).toBeVisible()
    await sheet.getByRole('button', { name: /Change|Set for this item/ }).click()
    await expect(page.getByRole('dialog', { name: /Restock target/ })).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('dialog', { name: /Restock target/ })).toHaveCount(0)
    await expect(sheet).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL('/inventory')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('spec R16: deep link with Add to a group closes child then sheet on successive Back', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`/inventory?item=${items[7].itemId}`)
    const sheet = page.getByRole('dialog', { name: 'Synth detail 08' })
    await expect(sheet).toBeVisible()
    await sheet.getByRole('button', { name: 'Edit categories and group', exact: true }).click()
    await sheet.getByRole('button', { name: 'Add to a group…' }).click()
    await expect(page.getByRole('dialog', { name: /Add Synth detail 08 to/ })).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('dialog', { name: /Add Synth detail 08 to/ })).toHaveCount(0)
    await expect(sheet).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL('/inventory')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('spec 06: a touch scroll that starts on a row does not open the sheet', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/inventory')
    const row = page.getByRole('article').first()
    await expect(row).toBeVisible()
    const box = await row.boundingBox()
    if (!box) throw new Error('row has no box')
    const client = await page.context().newCDPSession(page)
    const x = Math.round(box.x + box.width / 2)
    const startY = Math.round(box.y + box.height / 2)
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: startY }] })
    for (let step = 1; step <= 8; step += 1) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: startY - step * 20 }],
      })
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await client.detach()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('spec 19 and spec 20: opening and closing an item keeps the row, search and filter', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await expect(page.getByRole('heading', { name: 'Synth detail 40' })).toBeVisible()
    await page.getByLabel('Search products or groups').fill('detail')
    const target = page.getByRole('heading', { name: 'Synth detail 25' })
    await target.scrollIntoViewIfNeeded()
    const before = await scrollTop(page)
    expect(before).toBeGreaterThan(100)
    const row = page.getByRole('article').filter({ has: target })
    await row.getByRole('link', { name: 'Details for Synth detail 25' }).click()
    const sheet = page.getByRole('dialog', { name: 'Synth detail 25' })
    await expect(sheet).toBeVisible()
    await sheet.getByRole('button', { name: 'Close' }).click()
    const inventoryList = page.getByRole('region', { name: 'Inventory' })
    await expect(inventoryList.getByRole('heading', { name: 'Synth detail 25', exact: true })).toBeVisible()
    await expect(page.getByLabel('Search products or groups')).toHaveValue('detail')
    expect(Math.abs(await scrollTop(page) - before)).toBeLessThanOrEqual(1)
  })

  test('spec 21: browser Back and the header tab return to the saved list', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await page.getByLabel('Search products or groups').fill('detail')
    const target = page.getByRole('heading', { name: 'Synth detail 25' })
    await target.scrollIntoViewIfNeeded()
    const before = await scrollTop(page)
    await page.getByRole('article').filter({ has: target }).getByRole('link', { name: 'Details for Synth detail 25' }).click()
    await page.waitForURL(/item=/)
    await page.goBack()
    await expect(page.getByLabel('Search products or groups')).toHaveValue('detail')
    expect(Math.abs(await scrollTop(page) - before)).toBeLessThanOrEqual(1)
    await page.goForward()
    await page.waitForURL(/item=/)
    await page.goBack()
    await expect(page.getByLabel('Search products or groups')).toHaveValue('detail')
    expect(Math.abs(await scrollTop(page) - before)).toBeLessThanOrEqual(1)
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'History' }).click()
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Inventory' }).click()
    await expect(page.getByLabel('Search products or groups')).toHaveValue('detail')
    expect(Math.abs(await scrollTop(page) - before)).toBeLessThanOrEqual(1)
  })

  test('spec 22: a delayed return holds scroll on the placeholder', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await page.getByLabel('Search products or groups').fill('detail')
    const target = page.getByRole('heading', { name: 'Synth detail 25' })
    await target.scrollIntoViewIfNeeded()
    const before = await scrollTop(page)
    await page.route('**/api/inventory', async (route) => {
      if (route.request().method() === 'GET') await new Promise((resolve) => setTimeout(resolve, 500))
      await route.continue()
    })
    const sections = page.getByRole('navigation', { name: 'Sections' })
    await sections.getByRole('link', { name: 'History' }).click()
    await sections.getByRole('link', { name: 'Inventory' }).click()
    const inventoryList = page.getByRole('region', { name: 'Inventory' })
    // The placeholder is aria-hidden with no text, so a test id is the only handle.
    const placeholder = page.getByTestId('shelf-placeholder')
    await expect(placeholder).toBeVisible()
    const during = await scrollTop(page)
    expect(during).toBeGreaterThan(100)
    expect(Math.abs(during - before)).toBeLessThanOrEqual(1)
    const loadingStatus = page.getByRole('status').filter({ hasText: 'Loading inventory' })
    await expect(loadingStatus).toHaveCount(1)
    await expect(placeholder).toHaveAttribute('aria-hidden', 'true')
    await expect(inventoryList).toHaveAttribute('aria-busy', 'true')
    await expect(inventoryList.getByRole('heading', { name: 'Synth detail 25', exact: true })).toBeVisible()
    await expect(loadingStatus).toHaveCount(0)
    await expect(inventoryList).toHaveAttribute('aria-busy', 'false')
    expect(Math.abs(await scrollTop(page) - before)).toBeLessThanOrEqual(1)
    await expect(page.getByRole('status').filter({ hasText: 'Loading inventory' })).toHaveCount(0)
  })

  test('spec 26: the Inventory tab resets the list when it is already open', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await page.getByLabel('Search products or groups').fill('detail')
    await page.getByRole('link', { name: 'Details for Synth detail 03' }).click()
    await expect(page.getByRole('dialog', { name: 'Synth detail 03' })).toBeVisible()
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Inventory' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByLabel('Search products or groups')).toHaveValue('')
    expect(await scrollTop(page)).toBe(0)
  })

  test('spec 27: saving a target from the item pane leaves scroll in place', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    const target = page.getByRole('heading', { name: 'Synth detail 25' })
    await target.scrollIntoViewIfNeeded()
    const before = await scrollTop(page)
    const row = page.getByRole('article').filter({ has: target })
    await expect(row.getByRole('button', { name: 'Actions for Synth detail 25' })).toHaveCount(0)
    await row.getByRole('link', { name: 'Details for Synth detail 25' }).click()
    await page.getByRole('dialog', { name: 'Synth detail 25' }).getByRole('button', { name: /Change|Set for this item/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Restock target for Synth detail 25' })
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toHaveCount(0)
    expect(Math.abs(await scrollTop(page) - before)).toBeLessThanOrEqual(1)
  })

  test('spec 28: a #history link opens the pane at its recent activity', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Synth detail 03' }) }).getByRole('button', { name: 'History' })).toHaveCount(0)
    await page.goto(`/inventory?item=${items[2].itemId}#history`)
    const sheet = page.getByRole('dialog', { name: 'Synth detail 03' })
    const heading = sheet.getByRole('heading', { name: 'History', exact: true })
    await expect(heading).toBeVisible()
    await expect(heading).toBeFocused()
  })

  test('spec 29: History is inline and Back returns to the list', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await page.getByRole('link', { name: 'Details for Synth detail 04' }).click()
    const dialog = page.getByRole('dialog', { name: 'Synth detail 04' })
    await expect(dialog.getByRole('heading', { name: 'History', exact: true })).toBeVisible()
    await expect(page).toHaveURL(/item=/)
    await page.goBack()
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(/\/inventory$/)
  })

  test('spec 11 and spec 14: a long name wraps at 320 and the edit block does not jump', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await page.goto('/inventory')
    await page.getByRole('link', { name: /Details for Longname/ }).click()
    const dialog = page.getByRole('dialog')
    const title = dialog.getByRole('heading').first()
    await expect(title).toBeVisible()
    const overflow = await title.evaluate((element) => element.scrollWidth - element.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
    await dialog.getByRole('button', { name: /^Product details/ }).click()
    const edit = dialog.getByRole('button', { name: 'Edit product' })
    await expect(edit).toBeVisible()
    const before = await edit.boundingBox()
    await expect(dialog.getByText('Barcode', { exact: true })).toBeVisible()
    const after = await edit.boundingBox()
    expect(before && after && Math.abs(before.y - after.y)).toBeLessThanOrEqual(1)
  })

  test('spec 33 spec 34 and spec 35: Esc and Back close only the top overlay', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await page.getByRole('link', { name: 'Details for Synth detail 08' }).click()
    const sheet = page.getByRole('dialog', { name: 'Synth detail 08' })
    const before = await scrollTop(page)
    await sheet.getByRole('button', { name: /Change|Set for this item/ }).click()
    const editor = page.getByRole('dialog', { name: /Restock target/ })
    await expect(editor).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
    await expect(sheet).toBeVisible()
    await expect(page).toHaveURL(/item=/)
    await expect(sheet.getByRole('button', { name: /Change|Set for this item/ })).toBeFocused()
    expect(Math.abs(await scrollTop(page) - before)).toBeLessThanOrEqual(1)
    await expect(page.locator('[aria-current="true"]').filter({ has: page.getByRole('link', { name: 'Details for Synth detail 08' }) })).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Details for Synth detail 08' })).toBeFocused()

    await page.getByRole('link', { name: 'Details for Synth detail 08' }).click()
    await sheet.getByRole('button', { name: 'Edit categories and group', exact: true }).click()
    await sheet.getByRole('button', { name: 'Add to a group…' }).click()
    await expect(page.getByRole('dialog', { name: /Add Synth detail 08 to/ })).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('dialog', { name: 'Synth detail 08' })).toBeVisible()
    await expect(page).toHaveURL(/item=/)
    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.reload()
    await page.goto(`/inventory?item=${items[7].itemId}`)
    await expect(page.getByRole('dialog', { name: 'Synth detail 08' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(1)
  })

  test('spec 32: a group member with no item row cannot open a sheet', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory?filter=groups')
    await page.getByRole('button', { name: 'Expand Synth beans', exact: true }).click()
    const member = page.getByRole('group', { name: 'Unstocked group member' })
    await expect(member).toBeVisible()
    const cursor = await member.evaluate((element) => getComputedStyle(element).cursor)
    expect(cursor).not.toBe('pointer')
    await member.click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(member.getByRole('button')).toHaveCount(0)
    await expect(member.getByRole('link')).toHaveCount(0)
  })

  test('spec 30 and spec 31: contrast, touch size and screenshots', async ({ page }) => {
    test.setTimeout(120_000)
    const shot = async (name: string) => {
      await page.screenshot({ path: `${artifactDir}/${name}.png`, fullPage: false })
    }
    const assertTargets = async () => {
      const boxes = await page.getByRole('dialog').getByRole('button').evaluateAll((elements) =>
        elements.map((element) => {
          const box = element.getBoundingClientRect()
          return {
            name: element.getAttribute('aria-label') || element.textContent || '',
            width: box.width,
            height: box.height,
          }
        }),
      )
      expect(boxes.length).toBeGreaterThan(0)
      for (const box of boxes) {
        expect(box.width, box.name).toBeGreaterThanOrEqual(44)
        expect(box.height, box.name).toBeGreaterThanOrEqual(44)
      }
    }
    const axeSheet = async () => {
      const result = await axeScan(page).include('[role="dialog"]').analyze()
      expect(result.violations.map((violation) => violation.id)).toEqual([])
    }
    const detail = page.getByRole('dialog', { name: 'Synth detail 02' })

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await page.getByRole('link', { name: 'Details for Synth detail 02' }).click()
    await expect(detail).toBeVisible()
    await expect(detail.getByText('No photo')).toBeVisible()
    await assertTargets()
    await axeSheet()
    await shot('item-detail-1280-light-ideal')
    await shot('item-detail-1280-light-no-photo')

    await setScheme(page, 'dark')
    await expect(detail).toBeVisible()
    await axeSheet()
    await shot('item-detail-1280-dark-ideal')
    await shot('item-detail-1280-dark-no-photo')

    await page.setViewportSize({ width: 390, height: 844 })
    await setScheme(page, 'light')
    await expect(detail).toBeVisible()
    const phone = await detail.boundingBox()
    expect(phone!.y).toBe(0)
    expect(phone!.height).toBe(844)
    await assertTargets()
    await axeSheet()
    await shot('item-detail-390-light-ideal')
    await setScheme(page, 'dark')
    await expect(detail).toBeVisible()
    await axeSheet()
    await shot('item-detail-390-dark-ideal')

    await page.setViewportSize({ width: 320, height: 700 })
    await page.goto('/inventory')
    await page.getByRole('link', { name: /Details for Longname/ }).click()
    await expect(page.getByRole('dialog', { name: /Longname/ })).toBeVisible()
    await assertTargets()
    await axeSheet()
    await shot('item-detail-320-light-long-name')
    await setScheme(page, 'dark')
    await expect(page.getByRole('dialog', { name: /Longname/ })).toBeVisible()
    await shot('item-detail-320-dark-long-name')

    await page.setViewportSize({ width: 640, height: 400 })
    await setScheme(page, 'light')
    const zoomed = await page.getByRole('dialog').boundingBox()
    expect(zoomed && zoomed.width).toBeGreaterThan(600)
    expect(zoomed && zoomed.height).toBeGreaterThanOrEqual(288)
    await axeSheet()
    await shot('item-detail-200-zoom-light')

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory?item=missing-item')
    await expect(page.getByText('This product is no longer in your inventory.')).toBeVisible()
    await shot('item-detail-1280-light-deleted')
    await page.setViewportSize({ width: 320, height: 700 })
    await shot('item-detail-320-light-deleted')

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await page.getByRole('link', { name: 'Details for Synth detail 02' }).click()
    await detail.getByRole('button', { name: /Change|Set for this item/ }).click()
    await expect(page.getByRole('dialog', { name: /Restock target/ })).toBeVisible()
    await shot('item-detail-1280-light-editor')
    await page.keyboard.press('Escape')

    await page.context().setOffline(true)
    await expect(detail.getByText(/You're offline\. This is what we knew at/)).toBeVisible()
    await shot('item-detail-1280-light-offline')
    await page.context().setOffline(false)

    const delayList = async (route: import('@playwright/test').Route) => {
      const path = new URL(route.request().url()).pathname
      if (route.request().method() === 'GET' && path === '/api/inventory') {
        await new Promise((resolve) => setTimeout(resolve, 800))
      }
      await route.continue().catch(() => {})
    }
    // Hold the list until the loading sheet has been checked: a fixed delay
    // raced page load on slow runners and the sheet was gone before the check.
    let releaseList = () => {}
    const listHeld = new Promise<void>((resolve) => { releaseList = resolve })
    const holdList = async (route: import('@playwright/test').Route) => {
      const path = new URL(route.request().url()).pathname
      if (route.request().method() === 'GET' && path === '/api/inventory') await listHeld
      await route.continue().catch(() => {})
    }
    await page.evaluate(() => { localStorage.clear() })
    await page.route('**/api/inventory', holdList)
    await page.goto(`/inventory?item=${items[1].itemId}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('dialog', { name: 'Loading item' })).toBeVisible()
    await shot('item-detail-1280-light-loading')
    releaseList()
    await page.unroute('**/api/inventory')

    await page.goto('/inventory')
    const held = page.getByRole('heading', { name: 'Synth detail 25' })
    await held.scrollIntoViewIfNeeded()
    const heldScroll = await scrollTop(page)
    await page.route('**/api/inventory', delayList)
    await page.getByRole('article').filter({ has: held }).getByRole('link', { name: 'Details for Synth detail 25' }).click()
    const heldSheet = page.getByRole('dialog', { name: 'Synth detail 25' })
    await expect(heldSheet).toBeVisible()
    await heldSheet.getByRole('button', { name: 'Close' }).click()
    await expect(heldSheet).toHaveCount(0)
    await expect.poll(async () => Math.abs(await scrollTop(page) - heldScroll)).toBeLessThanOrEqual(2)
    await shot('item-detail-list-loading-held-scroll')
    await page.unroute('**/api/inventory')

    await page.goto('/inventory?filter=groups')
    await page.getByRole('button', { name: 'Expand Synth beans', exact: true }).click()
    await expect(page.getByRole('group', { name: 'Unstocked group member' })).toBeVisible()
    await shot('item-detail-group-member-no-item')
  })

  test('spec 40: reduced motion removes the placeholder pulse', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/inventory')
    const row = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Synth detail 25' }) })
    await expect(row).toBeVisible()
    await page.route('**/api/inventory', async (route) => {
      if (route.request().method() === 'GET' && new URL(route.request().url()).pathname === '/api/inventory') {
        await new Promise((resolve) => setTimeout(resolve, 400))
      }
      await route.continue().catch(() => {})
    })
    await page.evaluate(() => { localStorage.clear() })
    const sections = page.getByRole('navigation', { name: 'Sections' })
    await sections.getByRole('link', { name: 'History' }).click()
    await sections.getByRole('link', { name: 'Inventory' }).click()
    const placeholder = page.getByTestId('shelf-placeholder')
    await expect(placeholder).toBeVisible()
    const animation = await placeholder.evaluate((element) => getComputedStyle(element).animationName)
    expect(animation).toBe('none')
  })

  test('spec 23: a reload starts at the top', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    await page.getByRole('heading', { name: 'Synth detail 25' }).scrollIntoViewIfNeeded()
    expect(await scrollTop(page)).toBeGreaterThan(100)
    await page.reload()
    await expect(page.getByRole('article').first()).toBeVisible()
    expect(await scrollTop(page)).toBe(0)
  })

  test('spec 24: the last opened row is highlighted on return and the highlight clears', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/inventory')
    const row = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Synth detail 25' }) })
    const before = await row.boundingBox()
    await row.getByRole('link', { name: 'Details for Synth detail 25' }).click()
    await page.getByRole('dialog', { name: 'Synth detail 25' }).getByRole('button', { name: 'Close' }).click()
    await expect(row).toBeVisible()
    await expect(row).toHaveAttribute('aria-current', 'true')
    const after = await row.boundingBox()
    expect(after?.height).toBe(before?.height)
    await expect(row).not.toHaveAttribute('aria-current', 'true', { timeout: 3000 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await row.getByRole('link', { name: 'Details for Synth detail 25' }).click()
    await page.getByRole('dialog', { name: 'Synth detail 25' }).getByRole('button', { name: 'Close' }).click()
    await expect(row).toHaveAttribute('aria-current', 'true')
    const transition = await row.evaluate((element) => getComputedStyle(element).transitionProperty)
    expect(transition).not.toBe('background-color')
  })

  test('product links open and return within the other list hosts', async ({ page, request }) => {
    const target = items[1]
    const categoryResponse = await request.post('/api/restock/categories', { data: { name: 'Pane coverage' } })
    expect(categoryResponse.ok()).toBe(true)
    const category = await categoryResponse.json() as { id: string }
    expect((await request.post(`/api/restock/items/${target.itemId}/categories`, { data: { categoryId: category.id } })).ok()).toBe(true)
    expect((await request.post('/api/shopping-list/items', { data: { itemId: target.itemId, quantity: 1 } })).ok()).toBe(true)
    expect((await request.post('/api/scans', { data: { barcode: '230000000002', direction: 'stock_in', userId: 'user-1', unitCount: 1 } })).ok()).toBe(true)
    const groups = await (await request.get('/api/groups')).json() as { id: string; name: string }[]
    const group = groups.find((entry) => entry.name === 'Synth beans')!
    const hosts = [
      { path: '/', item: target },
      { path: '/history', item: target },
      { path: `/inventory/categories/${category.id}`, item: target },
      { path: `/groups/${group.id}`, item: items[0] },
      { path: `/groups/${group.id}/history`, item: items[0] },
    ]
    await page.setViewportSize({ width: 390, height: 844 })
    for (const host of hosts) {
      await page.goto(host.path)
      const link = page.locator(`[data-item-id="${host.item.itemId}"]`).first()
      await expect(link, host.path).toBeVisible()
      await link.click()
      await expect(page.getByRole('dialog', { name: host.item.name }), host.path).toBeVisible()
      await expect(page).toHaveURL(new RegExp(`item=${host.item.itemId}`))
      await page.goBack()
      await expect(page.getByRole('dialog', { name: host.item.name }), host.path).toBeHidden()
      await expect(page).toHaveURL(new RegExp(`${host.path.replaceAll('/', '\\/')}(?:\\?.*)?$`))
    }

    await page.goto('/shopping')
    await page.getByRole('button', { name: `Actions for ${target.name}` }).first().click()
    await page.getByRole('menuitem', { name: 'Open item' }).click()
    await expect(page.getByRole('dialog', { name: target.name })).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`item=${target.itemId}`))
    await page.goBack()
    await expect(page.getByRole('dialog', { name: target.name })).toBeHidden()
  })
})
