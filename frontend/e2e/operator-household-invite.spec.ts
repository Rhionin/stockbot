import { expect, test } from '@playwright/test'

const inviteEndpoint = '/api/operator/household-invites'

// Let the browser supply Origin instead of Playwright's global test header.
test.use({ extraHTTPHeaders: {} })

test('operator can create an invite without re-signing in after a request is refused', async ({ page }) => {
  await page.goto('/households')
  const panel = page.getByRole('region', { name: 'Invite someone else to start a household' })
  const create = panel.getByRole('button', { name: 'Create a start-household invite' })
  await expect(create).toBeVisible()

  await page.route(`**${inviteEndpoint}`, (route) => route.fulfill({
    status: 403,
    json: { code: 'request_origin_rejected', error: 'Request refused' },
  }), { times: 1 })
  await create.click()
  await expect(panel.getByRole('alert')).toHaveText("Stockbot couldn't verify this request. Reopen Stockbot from its usual address and try again.")
  await expect(create).toBeEnabled()

  const created = page.waitForResponse((response) =>
    new URL(response.url()).pathname === inviteEndpoint && response.request().method() === 'POST')
  await create.click()
  const response = await created
  expect(response.status()).toBe(201)
  expect(await response.request().headerValue('origin')).toBe(new URL(page.url()).origin)
  await expect(panel.getByRole('status')).toContainText(new URL('/invite/', page.url()).href)
})
