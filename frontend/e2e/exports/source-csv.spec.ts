import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { openViewTab } from '../helpers/viewTab'
import { captureDownload } from '../helpers/download'
import { elSelectByPlaceholder } from '../helpers/elplus'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'

/**
 * 「导出原始CSV」下载的是**上传时的源文件**，不是按当前筛选重算的产物。
 *
 * 判据形状：先让 Pass/Fail 筛选真的改变表格（Fail → 2/4 行），再点导出，
 * 断言下载文件与上传时的临时 CSV **逐字相等**、且含源表头注释行
 * （`[GENERAL]` / `Tester_Type`）。若实现退回 `to_csv`（按筛选重算），
 * 行数与注释行都会对不上 —— 只断「能下载到文件」那种写法两条实现都能过。
 */

/** 源文件：CTA8290D 形状（[GENERAL] + Tester_Type 注释行），4 行里 2 行 fail（SW_Bin≠1）。 */
const SOURCE_CSV = [
  '[GENERAL],',
  'Tester_Type,CTA8290DPlus,',
  '[Data]',
  'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,KELVIN_VIN,',
  'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,',
  'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,',
  'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,',
  '1,1,1,1,TRUE,1,0,0,None,4.1,10,1.0,',
  '2,1,2,1,FALSE,5,0,0,None,4.1,10,3.0,',
  '3,1,3,2,TRUE,1,0,0,None,4.2,10,1.5,',
  '4,1,4,2,FALSE,7,0,0,None,4.3,10,2.5,',
  '',
].join('\n')

const TOTAL_ROWS = 4
const FAIL_ROWS = 2

/** 查看数据 tab（当前可见 section）的顶层容器。 */
function viewScope(page: Page) {
  return page.locator('.content-section:visible').first()
}

test.describe('@p2 导出 - 原始 CSV', { tag: ['@p2', '@exports'] }, () => {
  let filename = ''
  let csvPath = ''

  test.beforeAll(async ({ browser }) => {
    filename = `e2e_src_${Date.now().toString(36)}.csv`
    csvPath = path.join(os.tmpdir(), filename)
    fs.writeFileSync(csvPath, SOURCE_CSV, 'utf-8')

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
    await deleteFilesByNameQuiet(page, 'e2e_src_')
    await ctx.close()
  })

  test('筛选生效时仍下载源文件字节（含表头注释行）', async ({ page }) => {
    await openViewTab(page, filename)
    await expect(page.locator('.ag-row').first()).toBeVisible({ timeout: 30_000 })

    // 全量 4 行 → 切 Fail 后应只剩 2 行：先证明筛选真的改变了表格。
    const countLine = viewScope(page).locator('p:visible').filter({ hasText: '条数据' }).first()
    await expect(countLine).toContainText(new RegExp(`共\\s*${TOTAL_ROWS}\\s*条数据`), { timeout: 15_000 })

    const pfSelect = elSelectByPlaceholder(viewScope(page), 'Pass/Fail筛选').first()
    await pfSelect.locator('.el-select__wrapper').click()
    await page.locator('.el-select-dropdown__item:visible').filter({ hasText: 'Fail' }).first().click()
    await expect(countLine).toContainText(new RegExp(`共\\s*${FAIL_ROWS}\\s*条数据`), { timeout: 15_000 })

    const download = await captureDownload(
      page,
      async () => {
        await viewScope(page).locator('button').filter({ hasText: '导出原始CSV' }).click()
      },
      'exports',
    )

    expect(download.suggestedName, '文件名应就是源文件名').toBe(filename)
    const source = fs.readFileSync(csvPath)
    const got = fs.readFileSync(download.savedPath)
    expect(got.equals(source), '下载内容必须与上传时的源文件逐字相等（不受 Fail 筛选影响）').toBe(true)
    const text = got.toString('utf-8')
    expect(text).toContain('[GENERAL]')
    expect(text).toContain('Tester_Type,CTA8290DPlus')
  })
})
