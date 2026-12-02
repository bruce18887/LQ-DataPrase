import { test, expect, type Locator, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'
import { expectChartRendered, waitLoadingGone } from '../helpers/charts'
import { selectAnalysisFile, selectParam, ensureChartToggles } from '../helpers/params'

/**
 * 直方图 value_range → 固化 chips 的点级圈定（需求 4 前端）。
 *
 * 与 serial-chip-highlight.spec.ts 同一块「同 serial 跨 Site」夹具：serial 4 在
 * site 2 是 10.0（高值）、在 site 1 是 1.0（常态）。直方图框选只含 10.0 的值域后：
 *  - 子集面板必须固化成 chips 且 n=1（serial 级会带进 site1 那一行 → n=2）；
 *  - 切参数重查体必须是 `"kind":"chips"` 且只含 {site:2, serial:4}；
 *  - 序列图 `高亮芯片` 只亮这一颗（旧行为按 serial 展开会把 site1 的低值点一起点亮）。
 *
 * 为什么先切 Data Range：RDL 档把 10/11/12 三个超限值收进同一根 overflow 兜底柱，
 * 值域框选只能整根命中（圈不出单颗 10.0）；DR 档按数据范围分箱，才能用真实值域
 * 框选到 10.0 一个点。切档是产品自带控件，选区仍走产品链路（convertToPixel 定像素
 * 只为抗无头环境的轴几何抖动，不伪造选区结果）。
 */
const SINGLE = '.single-param-tab'
const PREFIX = 'e2e_hist_chip_'

const CSV = [
  'CTA8280F,',
  'Device Name,TEST_DEVICE,',
  '[Data]',
  'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,KELVIN_VIN,VCC,',
  'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,V,',
  'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,3,',
  'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,3.6,',
  '1,1,1,1,TRUE,1,0,0,None,4.1,10,1.0,3.3,',
  '2,1,2,1,TRUE,1,0,0,None,4.1,10,1.5,3.2,',
  '3,1,3,1,TRUE,1,0,0,None,4.1,10,0.5,3.4,',
  '4,1,4,2,TRUE,1,0,0,None,4.2,10,10.0,3.3,',
  '5,1,5,2,TRUE,1,0,0,None,4.2,10,11.0,3.2,',
  '6,1,6,2,TRUE,1,0,0,None,4.2,10,12.0,3.3,',
  '7,1,4,1,TRUE,1,0,0,None,4.3,10,1.0,3.1,',
  '',
].join('\n')

let filename = ''
let csvPath = ''

interface Pt { serial: number | string; site?: number | string; realY?: number }

test.describe('直方图框选固化芯片身份（Site + serial）', { tag: ['@p1', '@analysis'] }, () => {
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

  async function openAnalysis(page: Page) {
    await gotoApp(page, '/analysis')
    await selectAnalysisFile(page, filename)
    await expect(page.getByRole('tab', { name: /单文件分析/ })).toBeVisible({ timeout: 20_000 })
    await waitLoadingGone(page.locator(SINGLE))
    await selectParam(page, 'KELVIN_VIN')
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
  }

  /** 范围类型 RDL → Data Range（一个 select 一击，响应按 `"range_type":"DR"` 等） */
  async function switchToDataRange(page: Page) {
    const resp = page.waitForResponse(
      (r) => r.url().includes('/analysis/histogram/')
        && r.request().method() === 'POST'
        && r.request().postData()?.includes('"range_type":"DR"') === true
        && r.status() < 500,
      { timeout: 20_000 },
    )
    const panel = page.locator(`${SINGLE} .left-panel`)
    await panel.locator('.el-select').filter({ hasText: 'RowDataLimit' }).first().click()
    await page.locator('.el-select-dropdown__item:visible')
      .filter({ hasText: 'Data Range' }).first().click()
    await resp
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
  }

  /** 按真实值域框选：convertToPixel 定像素（抗轴几何抖动），拖拽仍走产品 brush。 */
  async function brushValueRange(page: Page, lo: number, hi: number) {
    const hostSel = `${SINGLE} [data-chart-key="hist"] .histogram-chart-wrapper .chart-container`
    await page.locator(hostSel).evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const coords = await page.locator(hostSel).evaluate((el: any, [aLo, aHi]) => {
      const chart = el.__echartsInstance__
      const r = el.getBoundingClientRect()
      const g = chart.getModel().getComponent('grid', 0).coordinateSystem.getRect()
      const x0 = chart.convertToPixel({ xAxisIndex: 0 }, aLo) as number
      const x1 = chart.convertToPixel({ xAxisIndex: 0 }, aHi) as number
      return { x0: r.left + x0, x1: r.left + x1, y: r.top + g.y + g.height / 2 }
    }, [lo, hi] as [number, number])
    await page.mouse.move(coords.x0, coords.y)
    await page.mouse.down()
    await page.mouse.move(coords.x1, coords.y, { steps: 8 })
    await page.mouse.up()
    return { x: (coords.x0 + coords.x1) / 2, y: coords.y }
  }

  /** 读序列图高亮叠加层与底层 Site 系列的点级身份（serial/site/realY）。 */
  function chartPoints(host: Locator): Promise<{ hl: Pt[]; base: Pt[] }> {
    return host.evaluate((el: any) => {
      const series = el.__echartsInstance__?.getOption?.()?.series ?? []
      const pick = (s: any) => (s.data ?? []).map((p: any) => ({
        serial: p.realSerial, site: p.site, realY: p.realY,
      }))
      return {
        hl: series.filter((s: any) => s.name === '高亮芯片').flatMap(pick),
        base: series.filter((s: any) => /^Site /.test(s.name)).flatMap(pick),
      }
    })
  }

  test('只含 10.0 的值域框选 → 子集 1 颗芯片，高亮仅 site2/serial4', async ({ page }) => {
    await openAnalysis(page)
    await switchToDataRange(page)

    // 9.8~10.2 只覆盖 serial 4 在 site 2 的 10.0；11.0 / 12.0 与 site1 的 1.0 都在框外
    const clickAt = await brushValueRange(page, 9.8, 10.2)
    await expect(page.locator('.chart-brush-overlay').first()).toBeVisible({ timeout: 10_000 })

    // 子集首载就是这发 value_range 请求：响应必须带芯片身份（Task 1 后端契约）
    const subsetResp = page.waitForResponse(
      (r) => r.url().includes('/analysis/histogram/')
        && r.request().method() === 'POST'
        && r.request().postData()?.includes('"kind":"value_range"') === true
        && r.status() < 500,
      { timeout: 20_000 },
    )
    await page.mouse.click(clickAt.x, clickAt.y, { button: 'right' })
    await expect(page.locator('[data-chart-context-menu]')).toBeVisible({ timeout: 20_000 })
    await page.locator('[data-menu-create-subset]').click()

    const body = await (await subsetResp).json()
    expect(body.selection_site_col).toBe('Site_No')
    expect((body.selection_chips ?? []).map((c: { site?: unknown; serial: unknown }) => ({
      site: Number(c.site), serial: Number(c.serial),
    }))).toEqual([{ site: 2, serial: 4 }])

    const panel = page.locator('[data-subset-panel]')
    await expect(panel).toHaveCount(1)
    await expect(panel).toHaveAttribute('data-subset-n', '1', { timeout: 15_000 })
    const title = panel.locator('.subset-panel__title')
    // 「1 颗芯片」= 固化产物是 chips（serial 级会显示「1 颗序列」）
    await expect(title).toContainText('KELVIN_VIN 子集')
    await expect(title).toContainText('1 颗芯片')

    // 子集展示后开启序列图：高亮由面板 chips 接管
    await ensureChartToggles(page, { serial: true })
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="serial"]`))
    const host = page.locator(`${SINGLE} .serial-chart-wrapper div[_echarts_instance_]`)

    // 非空转判据：底层数据里确实存在同 serial 的低值孪生点（site1 / 1.0），
    // 高亮却只有 1 颗 —— 旧行为按 serial 展开会亮 2 颗。
    await expect.poll(async () => {
      const s = await chartPoints(host)
      return {
        n: s.hl.length,
        twin: s.base.some((p) => Number(p.serial) === 4 && Number(p.site) === 1
          && Math.abs(Number(p.realY) - 1.0) < 1e-9),
      }
    }, { timeout: 15_000 }).toEqual({ n: 1, twin: true })
    const st = await chartPoints(host)
    expect(Number(st.hl[0].site)).toBe(2)
    expect(Number(st.hl[0].serial)).toBe(4)
    expect(Math.abs(Number(st.hl[0].realY) - 10.0)).toBeLessThan(1e-9)

    // 切参数：面板以 chips 重查（serial 级会把 site1 那一行带进来 → n=2）
    const requery = page.waitForResponse(
      (r) => r.url().includes('/analysis/histogram/')
        && r.request().method() === 'POST'
        && r.request().postData()?.includes('"kind":"chips"') === true
        && r.request().postData()?.includes('"params":["VCC"]') === true,
      { timeout: 20_000 },
    )
    await selectParam(page, 'VCC')
    const resp = await requery
    expect(resp.status()).toBe(200)
    const sel = JSON.parse(resp.request().postData() || '{}').selection
    expect(sel.kind).toBe('chips')
    expect(sel.site_col).toBe('Site_No')
    expect(sel.chips.map((c: { site: unknown; serial: unknown }) => ({
      site: Number(c.site), serial: Number(c.serial),
    }))).toEqual([{ site: 2, serial: 4 }])

    await waitLoadingGone(page.locator(SINGLE))
    await expect(panel).toHaveAttribute('data-subset-n', '1', { timeout: 15_000 })
    const title2 = panel.locator('.subset-panel__title')
    await expect(title2).toContainText('VCC 子集')
    await expect(title2).toContainText('1 颗芯片')
    // 切参数不清高亮：新参数图上仍是同一颗 (site2, serial4)
    await expect.poll(async () => (await chartPoints(host)).hl.length, { timeout: 15_000 }).toBe(1)
    const st2 = await chartPoints(host)
    expect(Number(st2.hl[0].site)).toBe(2)
    expect(Number(st2.hl[0].serial)).toBe(4)
  })
})
