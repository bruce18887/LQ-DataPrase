import { test, expect } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'
import { DATA_DIR, PRIMARY_SAMPLE_FILE } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'

const BATCH_BASE_DIR = path.join(DATA_DIR, 'media', 'data', 'admin', 'batch')

test.describe('批次良率 Excel 导出', { tag: ['@p2', '@batch'] }, () => {
  test('@p2 导出真实 xlsx 并触发下载', async ({ page }) => {
    const ts = Date.now()
    const batchName = `000_E2E_XLSX_${ts}`
    const batchDir = path.join(BATCH_BASE_DIR, batchName)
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
      const saved = path.join(DATA_DIR, `batch-export-${ts}.xlsx`)
      await download.saveAs(saved)
      expect(fs.statSync(saved).size).toBeGreaterThan(0)
      fs.rmSync(saved, { force: true })
    } finally {
      fs.rmSync(batchDir, { recursive: true, force: true })
    }
  })
})
