import { expect, test } from '@playwright/test'

const pages = [
  '/intro/guide/01-overview',
  '/intro/guide/02-quickstart',
  '/intro/guide/03-dashboard',
  '/intro/guide/04-data',
  '/intro/guide/05-analysis',
  '/intro/guide/06-sftp',
  '/intro/guide/07-weight',
  '/intro/guide/08-settings',
  '/intro/guide/09-admin',
  '/intro/guide/11-versions',
  '/intro/guide/13-feature-matrix',
]

test.describe('@theme 介绍书响应式', { tag: ['@p2', '@theme'] }, () => {
  for (const path of pages) {
    test(`@p2 420px 无横向溢出：${path}`, async ({ page }) => {
      await page.setViewportSize({ width: 420, height: 900 })
      await page.goto(path, { waitUntil: 'load' })

      await expect
        .poll(() => page.evaluate(() => ({
          client: document.documentElement.clientWidth,
          scroll: document.documentElement.scrollWidth,
        })))
        .toEqual({ client: 420, scroll: 420 })
    })
  }

  test('@p2 420px 展开完整能力清单后仍无横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 900 })
    await page.goto('/intro/guide/04-data', { waitUntil: 'load' })
    const details = page.locator('.fc-details')
    for (let index = 0; index < await details.count(); index += 1) {
      await details.nth(index).locator('summary').click()
    }
    await expect.poll(() => page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }))).toEqual({ client: 420, scroll: 420 })
  })
})
