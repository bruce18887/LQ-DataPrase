import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'
import { waitLoadingGone } from '../helpers/charts'
import { selectAnalysisFile, selectParam, filterControl } from '../helpers/params'

const PREFIX = 'e2e_site_only_'
const SINGLE = '.single-param-tab'
const CSV = [
  'CTA8280F,',
  'Device Name,TEST_DEVICE,',
  '[Data]',
  'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,A,B,',
  'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,V,V,',
  'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,0,',
  'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,2,',
  '1,1,1,1,TRUE,99,0,0,None,4.1,10,3.0,1.0,',
  '2,1,2,1,TRUE,99,0,0,None,4.1,10,1.0,3.0,',
  '3,1,3,2,TRUE,1,0,0,None,4.1,10,1.0,1.0,',
  '4,1,4,2,TRUE,99,0,0,None,4.1,10,1.0,3.0,',
  '',
].join('\n')

let filename = ''
let csvPath = ''

async function openAnalysis(page: Page) {
  await gotoApp(page, '/analysis')
  await selectAnalysisFile(page, filename)
  await waitLoadingGone(page.locator(SINGLE))
  await selectParam(page, 'B')
  await waitLoadingGone(page.locator(SINGLE))
}

test.describe('SITE 仅此项 Fail', { tag: ['@p1', '@analysis'] }, () => {
  test.describe.configure({ mode: 'serial' })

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

  for (const theme of ['light', 'night'] as const) {
    test(`SITE 设置追加仅此项表（${theme}）`, async ({ page }) => {
      if (theme === 'night') {
        await page.addInitScript(() => localStorage.setItem('theme', 'night'))
      }
      await openAnalysis(page)
      const table = page.locator('[data-site-stats]')
      await expect(table).toContainText('50.000%(4)')
      // 未勾选时没有第二张表
      await expect(page.locator('[data-site-stats-only]')).toHaveCount(0)

      await page.getByTestId('site-stats-settings').click()
      await page.locator('.dp-site-stats-popper .el-checkbox')
        .filter({ hasText: '仅此项 Fail' }).click()
      // 原表口径不变，另行追加一张仅此项表
      await expect(table).toContainText('50.000%(4)')
      const onlyTable = page.locator('[data-site-stats-only]')
      await expect(onlyTable).toBeVisible()
      await expect(onlyTable).toContainText('33.333%(3)')
      await expect(page.locator('[data-site-stats-only-title]')).toContainText('仅此项 Fail')
      // 直方图 N 不受 SITE 开关影响
      const histN = page.locator(`${SINGLE} .stats-summary .stat-item`)
        .filter({ has: page.locator('.stat-label', { hasText: /^N$/ }) })
        .locator('.stat-value')
      await expect(histN).toHaveText('4')
    })
  }

  test('Bin1 时开关禁用', async ({ page }) => {
    await openAnalysis(page)
    await filterControl(page, 'data-only-bin1').click()
    await waitLoadingGone(page.locator(SINGLE))
    await page.getByTestId('site-stats-settings').click()
    const checkbox = page.locator('.dp-site-stats-popper .el-checkbox')
      .filter({ hasText: '仅此项 Fail' })
    await expect(checkbox).toHaveClass(/is-disabled/)
    await expect(page.locator('.dp-site-stats-popper')).toContainText('Bin1 已移除失败芯片')
  })
})
