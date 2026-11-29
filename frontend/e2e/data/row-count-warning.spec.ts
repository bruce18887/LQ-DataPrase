import { test, expect } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'

/**
 * 表头 Total 与解析行数不一致的接线证明（Task 7）。
 *
 * 判别组合（正则两写法 / 截短文件 201 / 同路径重传刷新两数）由 T1
 * `apps/datafiles/tests_declared_total.py` 承载；这里只证明两条用户可见接线：
 * ① 上传响应的 `row_count_mismatch` 变成 warning toast（文案含「Total=」）；
 * ② 文件列表该行出现警告图标（`data-testid=row-count-warning`）。
 *
 * 夹具在测试内自造、不依赖真实样例：含 `Tester_Type,CTA8290DPlus` 与 `[Data]`
 * 标记（识别为 CTA8290D 的最小条件），[SUMMARY] 声明 `Total,3` 但只给 2 行数据。
 */

const CSV_CONTENT = [
  '[GENERAL],',
  'Tester_Type,CTA8290DPlus,',
  '[SUMMARY]',
  'Total,3,100.00%,', // 表头声明 3 行
  '[Data]',
  'Serial_No,Part_No,Site_No,TestA',
  ',,,V',
  ',,,0.0',
  ',,,10.0',
  '1,P1,1,1.0', // 实际只有 2 行
  '2,P2,1,3.0',
].join('\n') + '\n'

test.describe('行数与表头 Total 校验', { tag: ['@p1', '@data'] }, () => {
  test('@p1 声明行数与实际不一致时告警但允许上传', async ({ page }) => {
    const name = `e2e_rowcount_${Date.now()}.csv`
    const tmpPath = path.join(os.tmpdir(), name)
    fs.writeFileSync(tmpPath, CSV_CONTENT)

    try {
      await gotoApp(page, '/data')
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      await uploadFile(page, tmpPath)

      // 只认「Total=」那条，避开同页可能存在的其它 warning toast。
      const warning = page
        .locator('.el-message--warning')
        .filter({ hasText: 'Total=' })
      await expect(warning).toBeVisible({ timeout: 30_000 })
      await expect(warning).toContainText('实际=2')
      await expect(warning).toContainText(name)

      // 上传成功但行数不符：文件仍在列表里，并在该行给出警告图标。
      const row = page
        .locator('.file-list-tab .el-table__row')
        .filter({ hasText: name })
      await expect(row).toBeVisible({ timeout: 30_000 })
      await expect(row.getByTestId('row-count-warning')).toBeVisible()
    } finally {
      // R2③：自建自清——残留行会按 -created_at 顶到 files[0]，污染后续用例。
      await deleteFilesByNameQuiet(page, 'e2e_rowcount_')
      cleanupQuiet(tmpPath)
    }
  })
})
