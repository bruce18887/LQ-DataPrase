import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { PRIMARY_SAMPLE_FILE } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'
import { uploadMultipleFiles } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'

/**
 * 组合功能（2026-08-29 需求 2 + 二轮增强 + 2026-11-25 两类组合改造）：
 * - 勾选多个单文件 → 工具栏「组合」打开统一弹窗 → 选「批次组合（工厂数据）」→ 新建批次
 * - 组合成功后：自动切到「组合管理」并激活该批次组合，单文件列表里原文件消失
 * - 组合管理里的来源批次目录仍表格化显示批次文件（行×列/大小/产品可见）
 * - 误组合的文件可「移出批次」→ 还原为单文件
 * - 追加语义：单文件可加入已有批次
 *
 * 注意：批次组合是物理移动（batch/<名称>/），删除批次 = 删除磁盘 + DB 记录，
 * 因此测试以「删除批次」收尾即完成清理。
 */

/** 等本轮 ts 对应的单文件全部注册完成（el-upload 逐文件并发，不能只等第一条 toast）。 */
async function waitForUploadedFiles(page: Page, prefix: string, ts: number, count: number): Promise<void> {
  const token = await page.evaluate(() => localStorage.getItem('access_token'))
  expect(token, '上传后应仍有登录 token').toBeTruthy()
  const headers = { Authorization: `Bearer ${token}` }
  await expect.poll(async () => {
    const resp = await page.request.get(
      `/api/v1/files/?page_size=9999&search=${encodeURIComponent(prefix)}`,
      { headers, failOnStatusCode: false, timeout: 15_000 },
    )
    if (!resp.ok()) throw new Error(`GET /api/v1/files/ failed: ${resp.status()}`)
    const body = await resp.json()
    const rows: Array<{ filename?: string }> = Array.isArray(body) ? body : (body.results ?? [])
    return rows.filter((r) => (r.filename ?? '').startsWith(`e2e_${prefix}_${ts}_`)).length
  }, { timeout: 45_000, intervals: [250, 500, 1000] }).toBe(count)
}

/** 上传 n 个唯一命名的单文件，返回临时文件路径列表 */
async function uploadSingles(page: Page, prefix: string, count: number): Promise<string[]> {
  const ts = Date.now()
  const paths: string[] = []
  for (let i = 0; i < count; i++) {
    const p = path.join(os.tmpdir(), `e2e_${prefix}_${ts}_${i}.csv`)
    fs.copyFileSync(PRIMARY_SAMPLE_FILE, p)
    paths.push(p)
  }
  try {
    // 上传区已展开则不点按钮（按钮是 toggle，重复点击会关闭上传区）
    const uploadVisible = await page.locator('.content-section:visible .upload-section').isVisible().catch(() => false)
    if (!uploadVisible) {
      await page.locator('button').filter({ hasText: '上传文件' }).click()
    }
    await uploadMultipleFiles(page, paths)
    await waitForUploadedFiles(page, prefix, ts, count)
    return paths
  } catch (error) {
    for (const p of paths) cleanupQuiet(p)
    throw error
  }
}

/** 展开默认折叠的来源批次目录，不改产品的默认折叠行为 */
async function expandSourceDirectory(page: Page) {
  const collapseHeader = page.getByTestId('batch-directory-section').locator('.el-collapse-item__header')
  if ((await collapseHeader.getAttribute('aria-expanded')) !== 'true') {
    await collapseHeader.click()
  }
  await expect(collapseHeader).toHaveAttribute('aria-expanded', 'true')
}

/** 单文件列表行定位：必须限定在可见面板（批次 Tab 的隐藏表格行会污染全局 .el-table__row） */
function rowByName(page: Page, name: string) {
  return page
    .locator('.content-section:visible .el-table .el-table__row')
    .filter({ hasText: name })
}

/** 通过 API 删除批次（用例末尾清理：批次内剩余文件一并清除） */
async function deleteBatchViaApi(page: Page, batchName: string) {
  await page.evaluate(async (n) => {
    const token = localStorage.getItem('access_token')
    await fetch(`/api/v1/batch-dirs/${encodeURIComponent(n)}/`, {
      method: 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
  }, batchName).catch(() => {})
}

test.describe('数据管理 → 组合（批次组合）/ 批次文件管理', { tag: ['@p2', '@data'] }, () => {
  test('组合为新批次 → 自动打开组合管理 → 移出还原单文件', async ({ page }) => {
    test.skip(!fs.existsSync(PRIMARY_SAMPLE_FILE), '样例数据缺失，跳过')

    await gotoApp(page, '/data')
    const paths = await uploadSingles(page, 'cmb_FT1', 2)
    const names = paths.map((p) => path.basename(p))
    const batchName = `E2E_CMB_${Date.now()}`

    try {
      // 勾选两行 → 打开组合弹窗（默认普通组合）→ 显式切到批次组合 → 输入名称提交
      for (const n of names) {
        await rowByName(page, n).locator('.el-checkbox').first().click()
      }
      const combineBtn = page.getByTestId('file-combine')
      await expect(combineBtn).toBeEnabled({ timeout: 5_000 })
      await combineBtn.click()
      await page.getByTestId('combine-kind-batch').click()
      await page.getByTestId('combine-new-name').fill(batchName)
      await page.getByTestId('combine-submit').click()

      await expect(page.getByText('已组合 2 个文件为批次').first())
        .toBeVisible({ timeout: 20_000 })

      // 组合成功后自动切到「组合管理」并激活该批次组合（类型徽标可见）
      await expect(page.locator('.tab-btn.active')).toContainText('组合管理')
      await expect(page.getByTestId('combination-current-name')).toHaveText(batchName)
      await expect(page.getByTestId('combination-kind-badge').first()).toBeVisible()
      await expect(page.getByTestId('combination-manage-table')).toContainText(batchName)

      // 单文件列表里原来的两个文件已消失
      await page.locator('.tabs-nav .tab-btn').filter({ hasText: '文件列表' }).click()
      for (const n of names) {
        await expect(rowByName(page, n)).toHaveCount(0, { timeout: 15_000 })
      }

      // 组合管理 Tab：来源批次目录表格化展示（行数 = 2，含行列/大小信息）
      await page.locator('.tabs-nav .tab-btn').filter({ hasText: '组合管理' }).click()
      await expect(page.locator('.tab-btn.active')).toContainText('组合管理')
      await expandSourceDirectory(page)
      const header = page.locator(`[data-testid="batch-header-${batchName}"]`)
      await expect(header).toBeVisible({ timeout: 15_000 })
      await expect(header.locator('.batch-count')).toHaveText('2 个文件')
      await header.click()
      const rows = page.locator(`[data-testid="batch-files-${batchName}"] .batch-file-row`)
      await expect(rows).toHaveCount(2, { timeout: 10_000 })
      await expect(rows.first()).toContainText('×')  // 行列
      await expect(rows.first()).toContainText(/KB|MB|B/)  // 大小
      await expect(rows.first()).toContainText('FT1')  // 阶段（文件名解析）
      await expect(rows.first()).toContainText('BPD60320')  // 测试程序
      await expect(rows.first().locator('.batch-filename-wrap')).toBeVisible()  // 文件名换行（设置默认开）

      // 移出 1 个文件 → 还原为单文件
      await rows.first().locator('.el-checkbox').click()
      const moveBtn = page.locator(`[data-testid="batch-files-${batchName}"] .batch-selection-bar button`)
      await expect(moveBtn).toContainText('移出选中的 1 个')
      await moveBtn.click()
      const confirmBtn = page.locator('.el-message-box').getByRole('button', { name: '移出', exact: true })
      await expect(confirmBtn).toBeVisible({ timeout: 10_000 })
      await confirmBtn.click()
      await expect(page.getByText(/已将 1 个文件移出批次/).first()).toBeVisible({ timeout: 15_000 })
      await expect(rows).toHaveCount(1, { timeout: 10_000 })

      // 单文件列表恰好恢复 1 个文件（不假设表格排序）
      await page.locator('.tabs-nav .tab-btn').filter({ hasText: '文件列表' }).click()
      await expect.poll(
        async () => (await rowByName(page, names[0]).count()) + (await rowByName(page, names[1]).count()),
        { timeout: 15_000 },
      ).toBe(1)
    } finally {
      await deleteBatchViaApi(page, batchName)
      for (const p of paths) cleanupQuiet(p)
    }
  })

  test('末页组合后页码收缩回到有效页并保留剩余文件', async ({ page }) => {
    test.skip(!fs.existsSync(PRIMARY_SAMPLE_FILE), '样例数据缺失，跳过')

    await gotoApp(page, '/data')
    const prefix = `cmb_page_${Date.now()}`
    const paths: string[] = []
    const batchName = `E2E_CMB_PAGE_${Date.now()}`
    const invalidPages: string[] = []
    const trackInvalidPage = (response: import('@playwright/test').Response) => {
      const url = new URL(response.url())
      if (url.pathname === '/api/v1/files/' && response.status() === 404) {
        invalidPages.push(url.search)
      }
    }
    page.on('response', trackInvalidPage)

    try {
      paths.push(...await uploadSingles(page, prefix, 22))
      await page.locator('.search-input input').fill(prefix)
      await expect(page.locator('.file-list-tab .section-title + .section-count')).toHaveText('22 个文件')
      await page.locator('.list-pagination .el-pager li.number').filter({ hasText: '2' }).click()
      await expect(page.locator('.file-list-tab .el-table__row')).toHaveCount(2)
      const lastPageRows = page.locator('.file-list-tab .el-table__row')
      await lastPageRows.nth(0).locator('.el-checkbox').first().click()
      await lastPageRows.nth(1).locator('.el-checkbox').first().click()
      await page.getByTestId('file-combine').click()
      await page.getByTestId('combine-kind-batch').click()
      await page.getByTestId('combine-new-name').fill(batchName)
      await page.getByTestId('combine-submit').click()

      await expect(page.getByText(/已组合 2 个文件为批次/).first()).toBeVisible()
      // 组合成功会自动切到组合管理：回到文件列表核对页码收缩到最后一页
      await page.locator('.tabs-nav .tab-btn').filter({ hasText: '文件列表' }).click()
      await expect(page.locator('.file-list-tab .section-title + .section-count')).toHaveText('20 个文件')
      await expect(page.locator('.file-list-tab .el-table__row')).toHaveCount(20)
      await expect(page.locator('.list-pagination .el-pagination')).toBeHidden()
      expect(invalidPages).toEqual([])
    } finally {
      page.off('response', trackInvalidPage)
      await deleteBatchViaApi(page, batchName)
      await deleteFilesByNameQuiet(page, prefix)
      for (const p of paths) cleanupQuiet(p)
    }
  })

  test('追加到已有批次：单文件加入批次后文件数 +1', async ({ page }) => {
    test.skip(!fs.existsSync(PRIMARY_SAMPLE_FILE), '样例数据缺失，跳过')

    await gotoApp(page, '/data')
    const batchName = `E2E_CMB_APP_${Date.now()}`
    const paths1 = await uploadSingles(page, 'cmba', 2)
    const names1 = paths1.map((p) => path.basename(p))
    let paths2: string[] = []

    try {
      // 组合 2 个文件为新批次
      for (const n of names1) {
        await rowByName(page, n).locator('.el-checkbox').first().click()
      }
      await page.getByTestId('file-combine').click()
      await page.getByTestId('combine-kind-batch').click()
      await page.getByTestId('combine-new-name').fill(batchName)
      await page.getByTestId('combine-submit').click()
      await expect(page.getByText('已组合 2 个文件为批次').first()).toBeVisible({ timeout: 20_000 })

      // 组合成功会自动切到组合管理，回文件列表继续追加
      await page.locator('.tabs-nav .tab-btn').filter({ hasText: '文件列表' }).click()
      paths2 = await uploadSingles(page, 'cmbb', 1)
      const name2 = path.basename(paths2[0])
      await expect(rowByName(page, name2)).toBeVisible({ timeout: 15_000 })
      await rowByName(page, name2).locator('.el-checkbox').first().click()
      await page.getByTestId('file-combine').click()
      await page.getByTestId('combine-kind-batch').click()
      // 弹窗切到「追加到已有批次」并选择目标
      await page.locator('.el-radio').filter({ hasText: '追加到已有批次' }).click()
      await page.getByTestId('combine-existing-select').click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: batchName }).first().click()
      await page.getByTestId('combine-submit').click()
      await expect(page.getByText('已组合 1 个文件为批次').first()).toBeVisible({ timeout: 20_000 })

      // 自动切到组合管理并激活该批次组合；来源批次文件数 = 3
      await expect(page.locator('.tab-btn.active')).toContainText('组合管理')
      await expandSourceDirectory(page)
      const header = page.locator(`[data-testid="batch-header-${batchName}"]`)
      await expect(header).toBeVisible({ timeout: 15_000 })
      await expect(header.locator('.batch-count')).toHaveText('3 个文件', { timeout: 10_000 })

      // 批次搜索：无关关键字 → 批次隐藏；批次名关键字 → 恢复可见
      const search = page.locator('[data-testid="batch-search"]')
      await search.fill('NO-SUCH-BATCH-NAME')
      await expect(page.locator(`[data-testid="batch-group-${batchName}"]`)).toBeHidden({ timeout: 5_000 })
      await search.fill(batchName)
      await expect(page.locator(`[data-testid="batch-group-${batchName}"]`)).toBeVisible({ timeout: 5_000 })
    } finally {
      await deleteBatchViaApi(page, batchName)
      for (const p of [...paths1, ...paths2]) cleanupQuiet(p)
    }
  })
})
