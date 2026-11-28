import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

for (const theme of ['light', 'night'] as const) {
  test.describe(`数据管理页签布局 @p2 ${theme}`, () => {
    test.use({ viewport: { width: 1093, height: 614 } })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    })

    test('125% 下页签保持单行且末页签可达', async ({ page }) => {
      await gotoApp(page, '/data')
      const nav = page.locator('.tabs-nav')
      const tabs = nav.locator('.tab-btn')
      await expect(tabs).toHaveCount(7)

      const navGeometry = await nav.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        right: el.getBoundingClientRect().right,
      }))
      expect(navGeometry.scrollWidth).toBeGreaterThan(navGeometry.clientWidth)

      const last = tabs.last()
      const lastRight = await last.evaluate((el) => el.getBoundingClientRect().right)
      expect(lastRight).toBeGreaterThan(navGeometry.right)

      const boxes = await tabs.evaluateAll((els) => els.map((el) => {
        const r = el.getBoundingClientRect()
        return { y: r.y, h: r.height }
      }))
      expect(Math.max(...boxes.map((b) => b.y)) - Math.min(...boxes.map((b) => b.y))).toBeLessThanOrEqual(1)
      expect(Math.max(...boxes.map((b) => b.h))).toBeLessThanOrEqual(48)

      await last.scrollIntoViewIfNeeded()
      await last.click()
      await expect(last).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText('Buyoff Form 生成', { exact: false })).toBeVisible()
    })
  })
}
