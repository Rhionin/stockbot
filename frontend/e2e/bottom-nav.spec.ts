import { expect, test } from '@playwright/test'
import { install, resetStage, stage } from './householdStageFixtures'

const SECTIONS = [
  { name: 'Scan Queue', path: '/' },
  { name: 'Inventory', path: '/inventory' },
  { name: 'History', path: '/history' },
  { name: 'Shopping List', path: '/shopping' },
] as const

async function open(page: import('@playwright/test').Page, width: number, height: number) {
  resetStage()
  stage.kind = 'account'
  await page.setViewportSize({ width, height })
  await install(page)
}

test('phone: sections are a bottom bar and each tab opens its page', async ({ page }) => {
  await open(page, 390, 844)
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Sections' })
  await expect(nav).toBeVisible()
  const box = (await nav.boundingBox())!
  expect(box.y + box.height).toBeCloseTo(844, 0)
  const header = (await page.getByTestId('app-header').boundingBox())!
  expect(header.y + header.height).toBeLessThan(box.y)
  for (const { name, path } of SECTIONS) {
    const link = nav.getByRole('link', { name })
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(48)
    await link.click()
    await expect(page).toHaveURL(new RegExp(path === '/' ? '/$' : path))
    await expect(link).toHaveAttribute('aria-current', 'page')
  }
})

test('phone: the last control of a long page is not covered by the bar', async ({ page }) => {
  await open(page, 390, 844)
  await page.goto('/household')
  const nav = page.getByRole('navigation', { name: 'Sections' })
  await expect(nav).toBeVisible()
  const last = page.locator('main').getByRole('button').last()
  await last.scrollIntoViewIfNeeded()
  await page.locator('main').evaluate((el) => { el.scrollTop = el.scrollHeight })
  const lastBox = (await last.boundingBox())!
  const navBox = (await nav.boundingBox())!
  expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(navBox.y)
})

test('desktop: sections stay in the header with no bottom bar', async ({ page }) => {
  await open(page, 1280, 800)
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Sections' })
  await expect(nav).toBeVisible()
  const box = (await nav.boundingBox())!
  const header = (await page.getByTestId('app-header').boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(header.y)
  expect(box.y + box.height).toBeLessThanOrEqual(header.y + header.height)
  await expect(nav).not.toHaveCSS('position', 'fixed')
})
