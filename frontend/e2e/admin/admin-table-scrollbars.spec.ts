import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

const VIEWPORT_125 = { width: 1093, height: 614 }

for (const theme of ['light', 'night'] as const) {
  test.describe(`管理表格滚动条 @p2 ${theme}`, () => {
    test.use({ viewport: VIEWPORT_125 })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    })

    for (const route of ['/admin/audit', '/admin/files'] as const) {
      test(`${route} 横向溢出时滚动条常显`, async ({ page }) => {
        await gotoApp(page, route)
        const wrap = page.locator('.el-table .el-scrollbar__wrap').first()
        await expect(wrap).toBeVisible()

        const overflow = await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)
        expect(overflow).toBeGreaterThan(0)

        const bar = page.locator('.el-table .el-scrollbar__bar.is-horizontal').first()
        await expect(bar).toHaveCSS('display', 'block')
        expect((await bar.boundingBox())?.width ?? 0).toBeGreaterThan(0)
      })
    }
  })
}
