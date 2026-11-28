import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'
import { openViewTab } from '../helpers/viewTab'
import { enableHeaderCounts } from '../helpers/headerCounts'

const PREFIX = 'e2e_hdr_count_'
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

/**
 * 横向渐进滚动直到 `probe` 渲染（与 view-data-header.spec.ts 的 scrollGridUntil 同形）。
 *
 * 不能一次性写 `scrollLeft = scrollWidth`：那只会平移**已渲染**的表头单元格，
 * 不会驱动 ag-grid 的列虚拟化重算（B 是倒数第二列，实测只写到 A，B 永远不进 DOM）。
 * 另外 ag-grid 列宽量完前 `scrollWidth === clientWidth`，先等可滚宽度出现。
 */
async function scrollHeaderUntil(page: Page, probe: string) {
  await page.locator('.ag-header-viewport').evaluate(async (el, sel) => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    let max = 0
    for (let i = 0; i < 100; i++) {
      max = el.scrollWidth - el.clientWidth
      if (max > 0 || document.querySelector(sel)) break
      await wait(100)
    }
    for (let x = 0; max > 0; x += 400) {
      el.scrollLeft = Math.min(x, max)
      await wait(60)
      if (document.querySelector(sel) || x >= max) return
    }
  }, probe)
}

test.describe('查看数据表头普查计数', { tag: ['@p2', '@data'] }, () => {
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

  test('A/B 表头显示固定全文件计数', async ({ page }) => {
    await openViewTab(page, filename)
    await enableHeaderCounts(page)
    await expect(page.locator('.ag-row').first()).toBeVisible({ timeout: 30_000 })
    // A/B 在系统列右侧，先横向滚到表头虚拟窗口里
    await scrollHeaderUntil(page, '.ag-header-cell[col-id="B"]')
    const aHeader = page.locator('.ag-header-cell[col-id="A"]')
    const bHeader = page.locator('.ag-header-cell[col-id="B"]')
    await expect(aHeader).toContainText('Valid 3 · Fail 1')
    await expect(bHeader).toContainText('Valid 2 · Fail 1')
    // 短计数（一位数）在 150px 内不折行 ⇒ 真实行盒恰好三行；种子文件的长计数
    // 同样三行的几何断言在 view-data-header.spec.ts 里。
    const boxes = await aHeader.locator('.ag-header-cell-text').evaluate((el) => {
      const node = el.firstChild as Text
      const s = node.textContent ?? ''
      const tops = new Set<number>()
      for (let i = 0; i < s.length; i++) {
        const r = document.createRange()
        r.setStart(node, i)
        r.setEnd(node, i + 1)
        const b = r.getBoundingClientRect()
        if (b.height > 0) tops.add(Math.round(b.top))
      }
      return tops.size
    })
    expect(boxes, '真实行盒应恰好三行').toBe(3)
  })
})
