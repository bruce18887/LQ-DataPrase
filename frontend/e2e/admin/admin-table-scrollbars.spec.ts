import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

const VIEWPORT_125 = { width: 1093, height: 614 }

for (const theme of ['light', 'night'] as const) {
  test.describe(`管理表格滚动条 @p2 ${theme}`, () => {
    test.use({ viewport: VIEWPORT_125 })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    })

    // /admin/files 在 2026-11-28 多了「全部用户存储占用」表：它是页面第一张表，
    // 列宽之和在 1093px 下不溢出。本用例要测的是文件清单那张表，必须按 testid 收窄。
    for (const [route, tableSel] of [
      ['/admin/audit', '.el-table'],
      ['/admin/files', '[data-testid="admin-files-table"]'],
    ] as const) {
      test(`${route} 横向溢出时滚动条常显`, async ({ page }) => {
        await gotoApp(page, route)
        const table = page.locator(tableSel).first()
        const wrap = table.locator('.el-scrollbar__wrap').first()
        await expect(wrap).toBeVisible()

        const overflow = await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)
        expect(overflow).toBeGreaterThan(0)

        const bar = table.locator('.el-scrollbar__bar.is-horizontal').first()
        await expect(bar).toHaveCSS('display', 'block')
        expect((await bar.boundingBox())?.width ?? 0).toBeGreaterThan(0)
      })
    }
  })
}
