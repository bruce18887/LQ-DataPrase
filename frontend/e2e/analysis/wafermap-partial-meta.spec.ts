import { test, expect } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'
import { expectChartRendered } from '../helpers/charts'
import { pickTabFile } from '../helpers/params'

/**
 * 部分坐标晶圆（4900 die < 5000）+ 图表上方文件信息条：
 * - 小样本也走 canvas 且关闭动画（旧实现 <5000 点走 SVG + animation，拖动/缩放闪烁）；
 * - 平移不触发缩放补丁 setOption，只有窗口缩放才发；
 * - 信息条显示文件名/测试日期/测试总时间/程序名/Lot/操作员（文件头元数据）。
 */

const PREFIX = 'e2e_wafer_partial_'
const PROGRAM = 'PARTIAL_CP.PGS'
const LOT = 'E2E_LOT_2701'
const OPERATOR = 'op_li'
const TEST_DATE = '2026-11-27'
const TOTAL_TIME = '0 day 0:01:40'

let filename = ''
let csvPath = ''

function buildCsv(): string {
  const rows: string[] = []
  for (let y = 0; y < 70; y++) {
    for (let x = 0; x < 70; x++) {
      rows.push(`1,1,True,1,100,${x},${y},1`)
    }
  }
  return [
    'STS8200 StationA',
    `Date:${TEST_DATE}`,
    'Tester ID:',
    `User:${OPERATOR}`,
    `Program:C:\\E2E\\${PROGRAM}`,
    'Handler: Prober.dll',
    'Site: All Sites',
    `LOT_ID:${LOT}`,
    `Beginning Time: ${TEST_DATE} 09:00:00`,
    `Ending Time: ${TEST_DATE} 09:01:40`,
    `Total Testing Time: ${TOTAL_TIME}`,
    'SITE_NUM,PART_ID,PASSFG,SOFT_BIN,T_TIME,X_COORD,Y_COORD,TEST_NUM',
    'Unit,,,,ms,,,',
    'LimitL,,,,,,,',
    'LimitU,,,,,,,',
    '',
    ...rows,
    '',
  ].join('\r\n')
}

test.describe('@p1 部分坐标晶圆与文件信息条', { tag: ['@p1', '@analysis'] }, () => {
  test.beforeAll(async ({ browser }) => {
    filename = `${PREFIX}${Date.now()}.csv`
    csvPath = path.join(os.tmpdir(), filename)
    fs.writeFileSync(csvPath, buildCsv(), 'utf-8')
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

  test('小样本走 canvas/无动画；平移不发补丁；缩放出 Bin 号；信息条取文件头', async ({ page }) => {
    test.setTimeout(180_000)
    const echartsErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && msg.text().includes('[ECharts]')) {
        echartsErrors.push(msg.text())
      }
    })

    await gotoApp(page, '/analysis')
    await page.getByRole('tab', { name: /晶圆图/ }).click()
    await pickTabFile(page, 'wafer', PREFIX)
    const loadBtn = page.locator('button').filter({ hasText: '加载晶圆图' })
    await expect(loadBtn).toBeEnabled({ timeout: 120_000 })

    const panel = page.getByRole('tabpanel', { name: /晶圆图/ })
    const respPromise = page.waitForResponse(
      (r) => r.url().includes('/analysis/wafer_map/') && r.request().method() === 'POST',
      { timeout: 180_000 },
    )
    await loadBtn.click()
    expect((await respPromise).status()).toBe(200)
    await expect(panel.locator('[data-wafer-stat-table]')).toBeVisible({ timeout: 30_000 })

    // 信息条：六个字段都来自文件头（详情接口 metadata）
    const metaBar = panel.locator('[data-wafer-file-meta]')
    await expect(metaBar).toBeVisible({ timeout: 30_000 })
    await expect(metaBar.locator('.wfm-name')).toHaveText(filename)
    const field = (label: string) => metaBar.locator('.wfm-field').filter({ hasText: label })
    await expect(field('测试日期')).toContainText(TEST_DATE)
    await expect(field('测试总时间')).toContainText(TOTAL_TIME)
    await expect(field('程序名')).toContainText(PROGRAM)
    await expect(field('Lot')).toContainText(LOT)
    await expect(field('操作员')).toContainText(OPERATOR)

    const chart = panel.locator('div[_echarts_instance_]').first()
    await expectChartRendered(chart, 0, 60_000)

    const read = () => chart.evaluate((el: any) => {
      const inst = el.__echartsInstance__
      const opt = inst.getOption()
      const pass = (opt.series as any[]).find((s) => s.id === 'die-pass')
      const label = Array.isArray(pass.label) ? pass.label[0] : pass.label
      const anim = Array.isArray(opt.animation) ? opt.animation[0] : opt.animation
      const size = Array.isArray(pass.symbolSize) ? pass.symbolSize[0] : pass.symbolSize
      return {
        canvas: !!el.querySelector('canvas'),
        animation: anim,
        labelShown: !!label?.show,
        size,
      }
    })

    const before = await read()
    expect(before.canvas, '4900 die 也必须走 canvas').toBe(true)
    expect(before.animation, '晶圆图必须关闭动画').toBe(false)
    expect(before.labelShown, '全图视图 die 太小，不应显示 Bin 号').toBe(false)

    // 平移不应触发我们的缩放补丁（窗口宽度不变 → 尺寸不变）
    await chart.evaluate((el: any) => {
      const inst = el.__echartsInstance__
      const w = window as any
      w.__waferPatchCount = 0
      const orig = inst.setOption.bind(inst)
      inst.setOption = (...args: any[]) => {
        w.__waferPatchCount += 1
        return orig(...args)
      }
    })
    const box = await chart.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width / 2 + 48, box!.y + box!.height / 2 + 36, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(150)
    expect(await page.evaluate(() => (window as any).__waferPatchCount)).toBe(0)

    // 窗口缩到 10%：die 放大、中央出现 Bin 号，且本次缩放必须发补丁
    await chart.evaluate((el: any) => {
      const inst = el.__echartsInstance__
      inst.dispatchAction({ type: 'dataZoom', dataZoomId: 'wafer-zoom-x', start: 45, end: 55 })
      inst.dispatchAction({ type: 'dataZoom', dataZoomId: 'wafer-zoom-y', start: 45, end: 55 })
    })
    await expect.poll(() => read()).toMatchObject({ labelShown: true })
    const after = await read()
    expect(after.size).toBeGreaterThanOrEqual(12)
    expect(await page.evaluate(() => (window as any).__waferPatchCount)).toBeGreaterThan(0)
    expect(echartsErrors).toEqual([])
  })
})
