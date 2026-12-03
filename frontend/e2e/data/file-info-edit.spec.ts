import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { PRIMARY_SAMPLE_FILE } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'
import { uploadFile, expectUploadSuccess } from '../helpers/upload'

/**
 * 数据管理 /data：行内「编辑信息」弹窗（B4）的 T3 接线证明。
 *
 * 只证明一件事——**页面到后端这条线通电**：改显示名/产品/阶段覆盖 → 列表按新值渲染
 * → 刷新后仍在（落库而非前端内存）→ 工具栏搜索能按显示名命中 → 清空阶段覆盖回落自动。
 * 三个字段的去空白/大写与空串=清除的契约已由 T2（`test/unit/fileInfo.spec.ts`）与
 * 后端 T1 钉住，这里不逐组合点按钮（testing-gates §2 冲突裁决）。
 *
 * 命名全部带时间戳：同 slot 的其它 spec（`data.spec.ts`）用首行做精确断言，
 * 残留行会顶到 files[0] 造成假红 —— 收尾必须删掉本用例上传的那一行，见 finally。
 */

/**
 * 删除本用例上传的那一行（按 rawName 精确匹配 id 后 DELETE）。
 *
 * 为什么必须删：`data.spec.ts` 的「展开行」用例拿 **首行**（默认 -created_at 排序，
 * 即最新上传）并断言展开行标签**精确等于** `['完整文件名','行列','表头 Total',
 * '实际行数','测试程序','所有标签']`；改过显示名的行会多出一行「显示名」⇒ 同轮跑的
 * data.spec 假红（Task 3 评审 Important）。
 *
 * 为什么带 Authorization：`page.request` 只共享 cookie，**不读 localStorage 里的
 * token**（本套件 storageState 只导出 token，见 `fixtures/auth.setup.ts`）。不带就是
 * 401，而 401 在这里会被当成「没查到行」静默跳过，等于没清。取法与
 * `helpers/cleanup.ts` 的 `deleteFilesByNameQuiet` 同源。
 *
 * 失败只告警：清理属 teardown，不该把已通过的用例弄红；失败会留残留，打一条 console 便于排查。
 */
async function deleteUploadedFileQuiet(page: Page, rawName: string) {
  try {
    const token = await page.evaluate(() => localStorage.getItem('access_token'))
    if (!token) return
    const headers = { Authorization: `Bearer ${token}` }
    const list = await page.request.get(
      `/api/v1/files/?search=${encodeURIComponent(rawName)}&page_size=999`,
      { headers, failOnStatusCode: false, timeout: 30_000 },
    )
    if (!list.ok()) return
    const body = (await list.json()) as { results?: Array<{ id: number; filename: string }> }
    const hit = (body.results ?? []).find((r) => r.filename === rawName)
    if (hit?.id) {
      await page.request.delete(`/api/v1/files/${hit.id}/`, {
        headers, failOnStatusCode: false, timeout: 30_000,
      })
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn(`[cleanup] 删除上传行 ${rawName} 失败（残留测试数据）:`, e)
  }
}

test.describe('数据管理 /data 文件信息编辑', { tag: ['@data'] }, () => {
  test('@p1 编辑显示名/产品/阶段并持久化', async ({ page }) => {
    const ts = Date.now()
    const rawName = `e2e_info_${ts}.csv`
    const displayName = `e2e_display_${ts}`
    const tmp = path.join(os.tmpdir(), rawName)
    fs.copyFileSync(PRIMARY_SAMPLE_FILE, tmp)

    try {
      await gotoApp(page, '/data')
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      await uploadFile(page, tmp)
      await expectUploadSuccess(page)
      const row = page.locator('.content-section:visible .el-table__row').filter({ hasText: rawName })
      await expect(row).toBeVisible({ timeout: 15_000 })

      await row.getByTestId('file-action-edit-info').click()
      const dialog = page.locator('.el-dialog').filter({ hasText: '编辑文件信息' })
      await expect(dialog).toBeVisible()
      await dialog.getByTestId('file-info-display-name').fill(displayName)
      await dialog.getByTestId('file-info-product').fill('E2EMAN01')
      await dialog.getByTestId('file-info-stage').fill('QA9')
      await dialog.getByTestId('file-info-save').click()

      const renamed = page.locator('.content-section:visible .el-table__row').filter({ hasText: displayName })
      await expect(renamed).toBeVisible({ timeout: 15_000 })
      await expect(renamed.getByText('E2EMAN01')).toBeVisible()
      await expect(renamed.getByText('QA9')).toBeVisible()

      // 刷新后仍在（落库，不是前端内存）
      await page.reload()
      const reloaded = page.locator('.content-section:visible .el-table__row').filter({ hasText: displayName })
      await expect(reloaded).toBeVisible({ timeout: 15_000 })

      // 工具栏搜索命中显示名：搜索词只出现在 display_name 里（filename 是 e2e_info_<ts>.csv，
      // 产品/格式/标签都不含它）⇒「整表只剩这一行」才是真的按显示名搜到了；
      // 只断「这一行可见」的话，在搜索请求回来之前旧列表也满足，等于空转。
      const search = page.locator('.file-list-tab input[placeholder*="搜索"]')
      await search.fill(displayName)
      await expect(page.locator('.content-section:visible .el-table__row')).toHaveCount(1, { timeout: 15_000 })
      await expect(reloaded).toBeVisible()

      // 清空阶段覆盖 → 回落自动（本文件无阶段 token ⇒ QA9 消失）。
      // 先等「清空搜索」触发的 500ms 防抖重载回来再点：否则可能在整表重建的一瞬点在旧行上。
      // waitForResponse 必须在动作**之前**注册（lessons R2①）。
      const fullList = page.waitForResponse(
        (r) => r.url().includes('/api/v1/files/?') && r.url().includes('file_type=single')
          && !r.url().includes('search=') && r.status() === 200,
        { timeout: 15_000 },
      )
      await search.fill('')
      await fullList

      await reloaded.getByTestId('file-action-edit-info').click()
      await expect(dialog).toBeVisible()
      await dialog.getByTestId('file-info-stage').fill('')
      await dialog.getByTestId('file-info-save').click()
      await expect(reloaded.getByText('QA9')).toHaveCount(0, { timeout: 15_000 })
    } finally {
      fs.rmSync(tmp, { force: true })
      // 清掉上传行：否则同一 slot 后续 data.spec 的展开行标签精确断言
      // （['完整文件名','行列',...]）会多看到一行「显示名」而假红。
      await deleteUploadedFileQuiet(page, rawName)
    }
  })
})
