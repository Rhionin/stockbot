import { expect, test, type Page } from '@playwright/test'

const openMenu = async (page: Page) => {
  await page.getByRole('button', { name: /^Menu/ }).click()
  await expect(page.getByRole('menu')).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.goto('/shopping')
  await expect(page).toHaveURL(/\/shopping$/)
})

test('back closes the open menu first, then goes to the previous page', async ({ page }) => {
  await openMenu(page)

  await page.goBack()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page).toHaveURL(/\/shopping$/)

  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('closing the menu with Escape leaves no entry for back to visit', async ({ page }) => {
  await openMenu(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)

  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('a menu item that navigates is one back press from where the menu was opened', async ({ page }) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings$/)

  await page.goBack()
  await expect(page).toHaveURL(/\/shopping$/)
  await expect(page.getByRole('menu')).toHaveCount(0)
})
