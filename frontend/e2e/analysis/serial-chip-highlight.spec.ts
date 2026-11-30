import { test, expect } from '@playwright/test'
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
 * 序列框选高亮的点级身份（(Site, PART_ID)）回归：
 * 同一 Serial_No 跨两个 Site 各一行，右上框选只命中 site=2 的高值点；
 * 修复前按 serial 展开会把 site=1 的低值点一起点亮（整列高亮）。
 *
 * 夹具 7 行：serial 4 在 site 2（10.0，锚定轴顶）与 site 1（1.0，常态）；
 * 框选右上矩形覆盖 serial 4/5/6 的高值点，site=1 的 serial 4 必须不被点亮；
 * 打开子集直方图必须 n=3（不是 4）；查看数据深链必须带 site 并定位到 site=2 那行。
 */
const SINGLE = '.single-param-tab'
const PREFIX = 'e2e_serial_chip_'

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

interface HlPoint { serial: number | string; site?: number | string; realY?: number }

test.describe('序列框选点级高亮（Site + serial）', { tag: ['@p1', '@analysis'] }, () => {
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

  async function openSerial(page: import('@playwright/test').Page) {
    await gotoApp(page, '/analysis')
    await selectAnalysisFile(page, filename)
    await expect(page.getByRole('tab', { name: /单文件分析/ })).toBeVisible({ timeout: 20_000 })
    await waitLoadingGone(page.locator(SINGLE))
    await selectParam(page, 'KELVIN_VIN')
    await waitLoadingGone(page.locator(SINGLE))
    await ensureChartToggles(page, { serial: true })
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="serial"]`))
  }

  /**
   * 右上矩形：x 55%→98%、y 6%→30%，只覆盖锚定在轴顶的 serial 4/5/6（site=2）。
   * 下边界必须高于 site=1 的 serial 4（值 1.0）——0.45 会把它一起框进来，
   * 那是「框内点」而非「整列展开」，测不出本 bug。
   */
  async function brushTopRight(page: import('@playwright/test').Page) {
    const chartB = `${SINGLE} [data-chart-key="serial"] .chart-b`
    await page.locator(chartB).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box = await page.locator(chartB).boundingBox()
    expect(box).not.toBeNull()
    const b = box!
    await page.mouse.move(b.x + b.width * 0.55, b.y + b.height * 0.06)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.98, b.y + b.height * 0.30, { steps: 8 })
    await page.mouse.up()
    return { chartB, box: b }
  }

  /** 读高亮叠加层的点级身份（serial/site/realY）。 */
  function highlightPoints(host: import('@playwright/test').Locator): Promise<HlPoint[]> {
    return host.evaluate((el: any) => {
      const series = el.__echartsInstance__?.getOption?.()?.series ?? []
      return series.filter((s: any) => s.name === '高亮芯片')
        .flatMap((s: any) => s.data ?? [])
        .map((p: any) => ({ serial: p.realSerial, site: p.site, realY: p.realY }))
    })
  }

  async function brushUntilPoints(page: import('@playwright/test').Page, n: number) {
    const host = page.locator(`${SINGLE} .serial-chart-wrapper div[_echarts_instance_]`)
    for (let attempt = 0; attempt < 3; attempt++) {
      await brushTopRight(page)
      try {
        await expect.poll(async () => (await highlightPoints(host)).length,
          { timeout: 5_000 }).toBe(n)
        return host
      } catch {
        // 池内负载下 hit-test 偶发不落点：有界重拖，判据不放松
      }
    }
    await expect.poll(async () => (await highlightPoints(host)).length,
      { timeout: 5_000 }).toBe(n)
    return host
  }

  test('框选高值点 → 只点亮 site=2 的命中点（同 serial 的低值 Site 不亮）', async ({ page }) => {
    await openSerial(page)
    const host = await brushUntilPoints(page, 3)
    const points = await highlightPoints(host)
    expect(points.map((p) => Number(p.serial)).sort((a, b) => a - b)).toEqual([4, 5, 6])
    // 点级身份：三颗都在 site=2；site=1 的 serial 4（值 1.0）不得被点亮
    expect(points.every((p) => Number(p.site) === 2)).toBe(true)
    expect(points.some((p) => Math.abs(Number(p.realY) - 1.0) < 1e-9)).toBe(false)
  })

  test('打开子集直方图 → chips 精确圈定（n=3 而非 4）', async ({ page }) => {
    await openSerial(page)
    const host = await brushUntilPoints(page, 3)
    expect(host).toBeTruthy()

    const chartB = `${SINGLE} [data-chart-key="serial"] .chart-b`
    await page.locator(chartB).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box = await page.locator(chartB).boundingBox()
    expect(box).not.toBeNull()
    const b = box!

    const isChipSubset = (r: any) => {
      if (!r.url().includes('/analysis/histogram/') || r.request().method() !== 'POST') return false
      let body: any = {}
      try { body = JSON.parse(r.request().postData() || '{}') } catch { return false }
      const sel = body?.selection
      return sel?.kind === 'chips'
        && Array.isArray(sel.chips) && sel.chips.length === 3
        && sel.chips.every((c: any) => Number(c.site) === 2
          && [4, 5, 6].includes(Number(c.serial)))
    }
    const requery = page.waitForResponse(isChipSubset, { timeout: 20_000 })
    await page.mouse.click(b.x + b.width * 0.75, b.y + b.height * 0.25, { button: 'right' })
    await expect(page.locator('[data-chart-context-menu]')).toBeVisible({ timeout: 20_000 })
    await page.locator('[data-menu-open-subset]').click()

    const resp = await requery
    expect(resp.status()).toBe(200)
    const panel = page.locator('[data-subset-panel]')
    await expect(panel).toHaveCount(1)
    // n=3 = 后端按 (site, serial) 过滤后的行数；按 serial 会得到 4（含 site=1 的 serial 4）
    await expect(panel).toHaveAttribute('data-subset-n', '3', { timeout: 15_000 })
    await expect(panel.locator('.subset-panel__title')).toContainText('3 颗芯片')
  })

  test('查看数据 → 深链带 Site 并定位到 (serial 4, site 2)', async ({ page }) => {
    await openSerial(page)
    await brushUntilPoints(page, 3)

    const urls: URL[] = []
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) urls.push(new URL(f.url()))
    })
    const chartB = `${SINGLE} [data-chart-key="serial"] .chart-b`
    await page.locator(chartB).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box = await page.locator(chartB).boundingBox()
    expect(box).not.toBeNull()
    const b = box!

    const locateReq = page.waitForRequest(
      (r) => r.url().includes('/browse/')
        && r.url().includes('locate_serial=4')
        && r.url().includes('locate_site=2'),
      { timeout: 30_000 },
    )
    await page.mouse.click(b.x + b.width * 0.75, b.y + b.height * 0.25, { button: 'right' })
    await expect(page.locator('[data-menu-view-data]')).toBeVisible({ timeout: 20_000 })
    await page.locator('[data-menu-view-data]').click()

    const hits = () => urls.filter(
      (u) => u.pathname === '/data' && u.searchParams.get('tab') === 'view',
    )
    await expect.poll(() => hits().length, { timeout: 15_000 }).toBeGreaterThan(0)
    const q = hits()[0].searchParams
    expect(q.get('serial')).toBe('4')
    expect(q.get('serialCol')).toBe('Serial_No')
    expect(q.get('site')).toBe('2')
    expect(q.get('siteCol')).toBe('Site_No')

    const reqUrl = new URL((await locateReq).url())
    expect(reqUrl.searchParams.get('locate_serial')).toBe('4')
    expect(reqUrl.searchParams.get('locate_serial_col')).toBe('Serial_No')
    expect(reqUrl.searchParams.get('locate_site')).toBe('2')
    expect(reqUrl.searchParams.get('locate_site_col')).toBe('Site_No')
    await expect(page.locator('.view-data-goto-toast'))
      .toContainText('已定位到序列号 4（Site 2）', { timeout: 20_000 })
  })

  test('切参数高亮保持点级身份（同一批 Site+serial 在新参数图重画）', async ({ page }) => {
    await openSerial(page)
    const host = await brushUntilPoints(page, 3)

    await selectParam(page, 'VCC')
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="serial"]`))
    await expect.poll(async () => (await highlightPoints(host)).length,
      { timeout: 15_000 }).toBe(3)
    const points = await highlightPoints(host)
    expect(points.map((p) => Number(p.serial)).sort((a, b) => a - b)).toEqual([4, 5, 6])
    expect(points.every((p) => Number(p.site) === 2)).toBe(true)
  })
})
