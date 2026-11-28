import { test, expect } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp, navByMenu } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'

/**
 * 设置页 ↔ 查看数据快速来回：不得重拉网格块。
 *
 * 原行为 `onDeactivated → purgeInfiniteCache`：每份已打开的网格（最多 4 个标签）
 * 在切回时都会重拉一块（宽文件单块 1.2–2.7MB）并重建行。现改为离开路由后给
 * 60s 宽限（`useDeferredPurge.ts`）；页内切标签仍立刻清（那条由 renderer-memory 钉）。
 */
const PREFIX = 'e2e_nav_cache_'
const CSV = [
  'CTA8280F,', 'Device Name,TEST_DEVICE,', '[Data]',
  'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,A,B,',
  'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,V,V,',
  'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,0,',
  'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,2,',
  '1,1,1,1,TRUE,1,0,0,None,4.1,10,1.0,1.0,',
  '2,1,2,1,TRUE,99,0,0,None,4.1,10,3.0,1.0,',
  '3,1,3,2,TRUE,99,0,0,None,4.1,10,1.0,3.0,',
  '4,1,4,2,TRUE,99,0,0,None,4.1,10,1.0,1.0,',
  '',
].join('\n')

let filename = ''
let csvPath = ''

test.describe('路由切换保留查看数据块缓存', { tag: ['@p2', '@data'] }, () => {
  test.beforeAll(async ({ browser }) => {
    filename = `${PREFIX}${Date.now()}.csv`
    csvPath = path.join(os.tmpdir(), filename)
    fs.writeFileSync(csvPath, CSV, 'utf-8')
    const page = await browser.newPage()
    await gotoApp(page, '/data')
    await page.locator('button').filter({ hasText: '上传文件' }).click()
    await uploadFile(page, csvPath)
    await expect(page.getByText(/上传成功/).first()).toBeVisible({ timeout: 60_000 })
    await page.close()
  })

  test.afterAll(async ({ browser }) => {
    cleanupQuiet(csvPath)
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    const page = await ctx.newPage()
    await loginAs(page, 'admin')
    await deleteFilesByNameQuiet(page, PREFIX)
    await ctx.close()
  })

  test('@p2 切到系统设置再切回：零次 /browse/', async ({ page }) => {
    await gotoApp(page, '/data')
    const search = page.locator('input[placeholder="按文件名/程序名/标签搜索"]')
    await search.fill(filename.slice(0, 15))
    const row = page.locator('.el-table .el-table__row')
      .filter({ hasText: filename.slice(0, 12) }).first()
    await expect(row).toBeVisible({ timeout: 30_000 })
    await row.locator('button').filter({ hasText: '查看' }).click()
    await expect(page.locator('.tab-btn.active')).toContainText('查看数据')
    await expect(page.locator('.ag-row').first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1_000) // 首块与 summary 落定

    const hits: string[] = []
    page.on('request', (r) => {
      const url = r.url()
      if (url.includes('/api/v1/browse/')) hits.push(`browse ${url}`)
      if (/file_type=single/.test(url)) hits.push(`page ${url}`)
    })

    await navByMenu(page, '系统设置')
    await expect(page.locator('.settings-page')).toBeVisible({ timeout: 15_000 })
    await navByMenu(page, '数据管理')
    await expect(page.locator('.tab-btn.active')).toContainText('查看数据')
    await expect(page.locator('.ag-row').first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1_500)

    expect(hits, `切回后不应重拉块/分页列表：\n${hits.join('\n')}`).toHaveLength(0)
  })
})
