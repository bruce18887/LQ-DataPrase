import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'
import { DATA_DIR, PRIMARY_SAMPLE_FILE } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'
import { deleteBatchQuiet } from '../helpers/cleanup'

const BATCH_BASE_DIR = path.join(DATA_DIR, 'media', 'data', 'admin', 'batch')

/**
 * 清理后的残留判据：DELETE /batch-dirs/<name>/ 必须同时删掉 DataFile 行与批次组合
 * （lessons R2③ / 2026-10-13 规则3「删临时文件 ≠ 删 DB 行」）。
 *
 * token 读不到（页面已导航走 / 会话过期）时跳过 API 断言：cleanup 属于 teardown，
 * 不应把一次 token 失效变成假红；deleteBatchQuiet 在 finally 里已无条件调用。
 * 组合端点 `pagination_class = None`（`combination_views.py:23`），回包是裸数组，
 * 文件端点带分页 ⇒ 两种形状都按 `Array.isArray` / `results` 取。
 */
async function expectNoBatchResidue(page: Page, batchName: string): Promise<void> {
  let token: string | null = null
  try {
    token = await page.evaluate(() => localStorage.getItem('access_token'))
  } catch {
    return
  }
  if (!token) return
  const headers = { Authorization: `Bearer ${token}` }

  const filesResp = await page.request.get(
    `/api/v1/files/?page_size=9999&search=${encodeURIComponent(batchName)}`,
    { headers, failOnStatusCode: false, timeout: 30_000 },
  )
  const filesBody = await filesResp.json()
  const files: Array<{ batch_name?: string }> = Array.isArray(filesBody)
    ? filesBody
    : (filesBody.results ?? [])
  expect(
    files.filter((row) => row.batch_name === batchName),
    `DELETE /batch-dirs/${batchName}/ 后仍有 DataFile 行残留`,
  ).toEqual([])

  const combosResp = await page.request.get('/api/v1/combinations/?page_size=9999', {
    headers, failOnStatusCode: false, timeout: 30_000,
  })
  const combosBody = await combosResp.json()
  const combos: Array<{ batch_name?: string }> = Array.isArray(combosBody)
    ? combosBody
    : (combosBody.results ?? [])
  expect(
    combos.filter((row) => row.batch_name === batchName),
    `DELETE /batch-dirs/${batchName}/ 后仍有批次组合行残留`,
  ).toEqual([])
}

test.describe('批次良率 Excel 导出', { tag: ['@p2', '@batch'] }, () => {
  test('@p2 导出真实 xlsx 并触发下载', async ({ page }) => {
    const ts = Date.now()
    const batchName = `000_E2E_XLSX_${ts}`
    const batchDir = path.join(BATCH_BASE_DIR, batchName)
    const saved = path.join(DATA_DIR, `batch-export-${ts}.xlsx`)
    fs.mkdirSync(batchDir, { recursive: true })
    for (const name of [`E2E_${ts}_CP1_20260726.csv`, `E2E_${ts}_FT1_20260726.csv`]) {
      fs.copyFileSync(PRIMARY_SAMPLE_FILE, path.join(batchDir, name))
    }

    try {
      await gotoApp(page, '/dashboard')
      const status = await page.evaluate(async (dirName) => {
        const token = localStorage.getItem('access_token')
        const res = await fetch('/api/v1/batch-dirs/import/', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ dir_name: dirName }),
        })
        return res.status
      }, batchName)
      expect(status, `batch-dirs/import 应返回 201，实际 ${status}`).toBe(201)

      await page.reload()
      await page.locator('.el-tabs__item').filter({ hasText: '批次良率' }).click()
      const select = page.locator('.batch-selector .el-select').first()
      await select.click()
      const option = page
        .locator('.el-select-dropdown:visible').last()
        .locator('.el-select-dropdown__item')
        .filter({ hasText: batchName })
        .first()
      await expect(option).toBeVisible({ timeout: 10_000 })
      await option.click()

      const loadBtn = page.getByRole('button', { name: /加载批次报表/ })
      await expect(loadBtn).toBeEnabled()
      const yieldResp = page.waitForResponse(
        (r) => r.url().includes('/batch-report/batch_yield_data/'),
        { timeout: 30_000 },
      )
      await loadBtn.click()
      expect((await yieldResp).status()).toBe(200)

      const downloadPromise = page.waitForEvent('download', { timeout: 60_000 })
      await page.getByRole('button', { name: /导出 Excel/ }).click()
      const download = await downloadPromise

      expect(download.suggestedFilename()).toMatch(/\.xlsx$/)
      await download.saveAs(saved)
      expect(fs.statSync(saved).size).toBeGreaterThan(0)
    } finally {
      // 两层清理（顺序不能反：DELETE 端点先判目录存在，盘先删就 404 且行留下）：
      // ① 走产品通路删 DB 行 + 批次组合（helper 内部即 DELETE /batch-dirs/<name>/，同时 rmtree）；
      // ② best-effort 兜底删磁盘目录（API 已删时是空操作；Windows 句柄占用靠 maxRetries 扛）。
      fs.rmSync(saved, { force: true })
      await deleteBatchQuiet(page, batchName)
      try {
        fs.rmSync(batchDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
      } catch {
        // 目录已由 API 删除或句柄仍未释放；行级残留由下面两条断言兜底
      }
      await expectNoBatchResidue(page, batchName)
    }
  })
})
