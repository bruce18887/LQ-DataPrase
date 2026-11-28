import { test, expect } from '@playwright/test'

import { SEEDED_FILES } from '../fixtures/test-data'
import { openViewTab } from '../helpers/viewTab'

/**
 * 表头 Valid / Fail 计数改为默认关闭、由工具栏开关控制（2026-11-28）。
 *
 * 判据两层：开关默认 off；打开后真的发 include_counts=1 的 browse 请求。
 * 文案格式由 T2 的 browserColumns.spec.ts 钉着（宽表的第一批测试列在视口外，
 * 不该为了读表头去和 ag-grid 的列虚拟化较劲）。只断「切换后有条数」的话，
 * 后端若默认就算普查、前端开关只是隐藏，这条也会绿 —— 必须看请求。
 */
test.describe('查看数据表头统计开关', { tag: ['@data'] }, () => {
  test('@p1 默认关闭，开启后才请求 include_counts=1', async ({ page }) => {
    await openViewTab(page, SEEDED_FILES.CTA8280F_FT)
    const scope = page.locator('.content-section:visible').first()
    const toggle = scope.getByTestId('header-counts-switch')
    await expect(toggle).not.toHaveClass(/is-checked/)

    const countsResponse = page.waitForResponse(
      (r) => r.url().includes('/api/v1/browse/') && r.url().includes('include_counts=1'),
      { timeout: 60_000 },
    )
    await toggle.click()
    expect((await countsResponse).status()).toBe(200)
    await expect(toggle).toHaveClass(/is-checked/)
  })
})
