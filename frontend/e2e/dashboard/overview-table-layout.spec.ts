import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

const viewports = [
  { name: '100-small', width: 1366, height: 768, deviceScaleFactor: 1 },
  { name: '125-small', width: 1093, height: 614, deviceScaleFactor: 1.25 },
] as const

for (const theme of ['light', 'night'] as const) {
  for (const vp of viewports) {
    test.describe(`测试项总览布局 @p2 ${theme} ${vp.name}`, () => {
      test.use({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.deviceScaleFactor })

      test.beforeEach(async ({ page }) => {
        await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
        // 隔离工作树没有 Data/SampleData；用只读合成响应承载真实表格渲染，避免空库让用例空转。
        await page.route('**/api/v1/files/options/**', (route) => route.fulfill({
          json: { results: [{ id: 1, filename: 'layout-fixture.csv', program_name: 'LAYOUT', format_type: 'CTA8290D' }] },
        }))
        await page.route('**/api/v1/summary/**', (route) => route.fulfill({
          json: {
            file_id: 1,
            filename: 'layout-fixture.csv',
            program_name: 'LAYOUT',
            metrics: { total_rows: 10, pass_count: 8, fail_count: 2, yield_pct: 80, format: 'CTA8290D' },
            bin_pie_data: [],
            site_yield_data: [],
            fail_test_items: [],
            quality_overview: { numeric_items: 2, items_with_limits: 2, site_count: 1, bin_types: 1, fail_bin_count: 1 },
            bin_table_data: [],
            bin_site_columns: [],
            param_total: 2,
            top_n: 200,
            quality_alerts: [],
            test_item_overview: [
              { name: 'PARAM_A', data_count: 10, mean: 1, std: 0.1, min: 0.8, max: 1.2, range: 0.4, lsl: 0.5, usl: 1.5, cpk: 1.8, cpk_level: 'A', cpk_color: 'green', unit: 'V', fail_count: 0, percentage: 0 },
              { name: 'PARAM_B', data_count: 10, mean: 2, std: 0.2, min: 1.5, max: 2.5, range: 1.0, lsl: 1, usl: 3, cpk: 1.2, cpk_level: 'C', cpk_color: 'orange', unit: 'A', fail_count: 2, percentage: 20 },
            ],
          },
        }))
        await page.route('**/api/v1/files/1/**', (route) => route.fulfill({ json: { metadata: {} } }))
        await page.route('**/api/v1/analysis/uph/**', (route) => route.fulfill({ json: {} }))
      })

      test('横向溢出时常显滚动条并可滚到 Fail 列', async ({ page }) => {
        await gotoApp(page, '/dashboard')
        const wrap = page.locator('.overview-table .el-scrollbar__wrap').first()
        await expect(page.locator('.overview-table .el-table__row').first()).toBeVisible()

        // Range 列承重：PARAM_A 合成行 min 0.8 / max 1.2 ⇒ 极差按 4 位小数渲染为 0.4000
        // （列错位、公式回退或显示 N/A 都会让这条红；同行为 0.4000 的列只有 Range 一列）
        const paramARow = page.locator('.overview-table .el-table__row').filter({ hasText: 'PARAM_A' }).first()
        await expect(paramARow.locator('td').filter({ hasText: '0.4000' })).toHaveCount(1)

        const overflow = await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)
        expect(overflow).toBeGreaterThan(0)

        const bar = page.locator('.overview-table .el-scrollbar__bar.is-horizontal').first()
        await expect(bar).toHaveCSS('display', 'block')
        expect((await bar.boundingBox())?.width ?? 0).toBeGreaterThan(0)

        await wrap.evaluate((el) => { el.scrollLeft = el.scrollWidth })
        await wrap.scrollIntoViewIfNeeded()
        await page.waitForTimeout(100)
        // 2026-11-27 起列名统一为 Only Fail（其左侧新增 Total Fail）
        await expect(page.locator('.overview-table th').filter({ hasText: /^Only Fail$/ })).toBeInViewport()
      })
    })
  }
}
