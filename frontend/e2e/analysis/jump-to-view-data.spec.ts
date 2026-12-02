import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'
import { expectChartRendered, waitLoadingGone } from '../helpers/charts'
import { ensureChartToggles, selectAnalysisFile, selectParam } from '../helpers/params'

/**
 * 图表选区 → 右键「查看数据」→ `/data` 查看标签深链（spec 2026-11-28 §6.2）。
 *
 * 本 spec 断言端到端可观察状态（落在 /data + query + 菜单项 + 定位闭环），不拦截响应：
 * 跳转请求体的口径（带 exclusions、params/selection、include_kde=false）由
 * T2 `test/unit/viewDataJump.spec.ts` 钉住（lessons R2①）；深链参数构造
 * (`gotoQuery`) 由 T2 `test/unit/serialGoto.spec.ts` 钉住。
 * 首个用例覆盖 Task 13 的完整闭环：首包带 `locate_serial`/`locate_serial_col`、
 * 目标序列号行与参数列可见、`已定位到序列号 N` toast。
 *
 * 夹具刻意让右端三颗芯片的值（10/11/12）远超 RDL 上限 2：直方图右侧框选只能
 * 圈到「≥ 某个阈值」的溢出区间（D6 该侧无界），序列图里它们按 anchor=2 锚定在
 * 顶部——两处选区因此都稳定命中 serial 4/5/6，第一颗 = 4。
 */
const PREFIX = 'e2e_view_data_'
const SINGLE = '.single-param-tab'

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
  '3,1,3,2,TRUE,1,0,0,None,4.1,10,0.5,3.4,',
  '4,1,4,2,TRUE,1,0,0,None,4.2,10,10.0,3.3,',
  '5,1,5,2,TRUE,1,0,0,None,4.2,10,11.0,3.2,',
  '6,1,6,2,TRUE,1,0,0,None,4.2,10,12.0,3.3,',
  '',
].join('\n')

let filename = ''
let csvPath = ''

test.describe('选区右键查看数据', { tag: ['@p1', '@analysis'] }, () => {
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
    // storageState 必须显式清空：newContext 会继承 P1 的 admin.json 登录态，
    // token 有效期内 /login 被守卫弹回 /dashboard（同 subset-drilldown 的约定）。
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    const page = await ctx.newPage()
    await loginAs(page, 'admin')
    await deleteFilesByNameQuiet(page, PREFIX)
    await ctx.close()
  })

  async function openAnalysis(page: Page) {
    await gotoApp(page, '/analysis')
    await selectAnalysisFile(page, filename)
    await waitLoadingGone(page.locator(SINGLE))
    await selectParam(page, 'KELVIN_VIN')
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
  }

  /**
   * 在容器盒内按分数坐标右拖（横向），返回右键落点。
   *
   * 起点必须落在「排除 1.5（serial 2）、保留 10/11/12」的窗口里：直方图 x 轴是
   * RDL 限值窗（[0,2] + 两端 padding），1.5 的位置约在容器 55% 处，所以取 0.82；
   * 再往左会先命中 serial 2（实测 0.50 → `serial=2`），再往右无收益（轴右端封顶）。
   * 终点冲出绘图区右侧，由 D6 兜底柱把 hi 变成无界。右键落点只要还在容器内即可
   * （菜单不要求点在选区内）。
   */
  async function brushRightEdge(page: Page, sel: string) {
    await page.locator(sel).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box = await page.locator(sel).boundingBox()
    expect(box).not.toBeNull()
    const b = box!
    await page.mouse.move(b.x + b.width * 0.82, b.y + b.height * 0.5)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.97, b.y + b.height * 0.5, { steps: 8 })
    await page.mouse.up()
    return { x: b.x + b.width * 0.9, y: b.y + b.height * 0.5 }
  }

  /**
   * 记录本页每次导航（含 SPA 的 push/replace）的 URL。
   *
   * 深链 query 是一次性的：Task 13 起表格消费 goto 后 DataManagement 会
   * `router.replace({ query: {} })` 清掉它 —— 直接读 `page.url()` 就是在和清理赛跑
   * （首包响应一来 query 就没了）。这里按事件收集，再挑出那条带 `tab=view` 的。
   */
  function trackUrls(page: Page): URL[] {
    const urls: URL[] = []
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) urls.push(new URL(f.url()))
    })
    return urls
  }

  async function deepLinkQuery(urls: URL[]): Promise<URLSearchParams> {
    const hits = () => urls.filter(
      (u) => u.pathname === '/data' && u.searchParams.get('tab') === 'view',
    )
    await expect.poll(() => hits().length, { timeout: 15_000 }).toBeGreaterThan(0)
    return hits()[0].searchParams
  }

  test('直方图值域选区 → 查看数据（chips 点级深链，跳 /data）', async ({ page }) => {
    await openAnalysis(page)
    const urls = trackUrls(page)
    const chartB = `${SINGLE} [data-chart-key="hist"] .chart-b`
    const clickAt = await brushRightEdge(page, chartB)
    // DOM 断言：选区浮层出现 = 框选已登记（值域模式浮层留到菜单消费）。
    // 少了这一步，拖拽失手时右键菜单根本不开，失败信息会误导到菜单而不是框选。
    await expect(page.locator('.chart-brush-overlay').first()).toBeVisible({ timeout: 10_000 })

    await page.mouse.click(clickAt.x, clickAt.y, { button: 'right' })
    const menu = page.locator('[data-chart-context-menu]')
    await expect(menu).toBeVisible({ timeout: 20_000 })
    const viewItem = page.locator('[data-menu-view-data]')
    await expect(viewItem).toBeVisible()
    // 首包定位请求的监听必须注册在点击**之前**：请求在 /data 挂载后的第一个 tick 就发
    const locateReq = page.waitForRequest(
      (r) => r.url().includes('/browse/') && r.url().includes('locate_serial='),
      { timeout: 30_000 },
    )
    // 需求 4 的点级口径：本入口优先读响应顶层的 `selection_chips`（`useViewDataJump.ts`
    // 的 value_range 分支 → firstChip），深链与首包定位都带 (site, serial) 双键；
    // `selection_serials` 只作旧响应/无 Site 列文件的兼容回退。
    const selResp = page.waitForResponse(
      (r) => r.url().includes('/analysis/histogram/')
        && r.request().method() === 'POST'
        && r.request().postData()?.includes('"kind":"value_range"') === true
        && r.status() < 500,
      { timeout: 30_000 },
    )
    await viewItem.click()
    await expect(menu).toHaveCount(0)

    const selBody = await (await selResp).json()
    expect(selBody.selection_site_col).toBe('Site_No')
    expect((selBody.selection_chips ?? []).map((c: { site?: unknown; serial: unknown }) => ({
      site: Number(c.site), serial: Number(c.serial),
    }))).toEqual([
      { site: 2, serial: 4 }, { site: 2, serial: 5 }, { site: 2, serial: 6 },
    ])

    const q = await deepLinkQuery(urls)
    expect(q.get('param')).toBe('KELVIN_VIN')
    expect(Number(q.get('fileId'))).toBeGreaterThan(0)
    // 右端三颗（serial 4/5/6，值 10/11/12）全在 Site 2 → firstChip 取 serial 最小值 4，site=2
    expect(q.get('serial')).toBe('4')
    expect(q.get('serialCol')).toBe('Serial_No')
    // 点级深链：chips 带 site 时深链必须同时带 site/siteCol（否则多 Site 文件会定位到错 Site 的行）
    expect(q.get('site')).toBe('2')
    expect(q.get('siteCol')).toBe('Site_No')

    // ── Task 13：定位闭环（首包 URL → 行/列可见 → toast） ──
    const req = await locateReq
    const reqUrl = new URL(req.url())
    expect(reqUrl.searchParams.get('locate_serial')).toBe('4')
    expect(reqUrl.searchParams.get('locate_serial_col')).toBe('Serial_No')
    // 首包定位同样带 site 双键（`gotoQuery` 从深链 query 读出）
    expect(reqUrl.searchParams.get('locate_site')).toBe('2')
    expect(reqUrl.searchParams.get('locate_site_col')).toBe('Site_No')

    await expect(page.getByRole('tab', { name: /查看数据/ })).toHaveAttribute('aria-selected', 'true')
    // 点级定位的 toast 带 Site（`useSerialGoto.ts` 的 label）：它是「按 (serial, site) 定位」的
    // 直接证据 —— 只按 serial 定位时这里没有「（Site 2）」。
    await expect(page.locator('.view-data-goto-toast')).toContainText('已定位到序列号 4（Site 2）', {
      timeout: 20_000,
    })
    // 目标行可见：序列列默认钉在左侧，单元格文本就是序列号
    const pinnedRow = page.locator('.ag-pinned-left-cols-container .ag-row')
      .filter({ has: page.locator('.ag-cell[col-id="Serial_No"]', { hasText: /^4$/ }) })
      .first()
    await expect(pinnedRow).toBeVisible({ timeout: 20_000 })
    // 行级证据：命中行的 Site_No 单元格必须是 2（同一 serial 跨 Site 时区分「哪一颗」）
    const rowIndex = await pinnedRow.getAttribute('row-index')
    expect(rowIndex).not.toBeNull()
    await expect(
      page.locator(
        `.ag-center-cols-container .ag-row[row-index="${rowIndex}"] .ag-cell[col-id="Site_No"]`,
      ),
    ).toHaveText('2', { timeout: 20_000 })
    // 目标参数列表头可见（ensureColumnVisible 的可见判据）
    await expect(page.locator('.ag-header-cell[col-id="KELVIN_VIN"]')).toBeVisible()
  })

  test('序列图矩形选区 → 查看数据（序列号已知，不发请求）', async ({ page }) => {
    await openAnalysis(page)
    const urls = trackUrls(page)
    await ensureChartToggles(page, { serial: true })
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="serial"]`))

    const chartB = `${SINGLE} [data-chart-key="serial"] .chart-b`
    await page.locator(chartB).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box = await page.locator(chartB).boundingBox()
    expect(box).not.toBeNull()
    const b = box!
    // 与 serial-subset-panel.spec 同一块矩形：右上覆盖 serial 4/5/6（锚定在顶部）
    await page.mouse.move(b.x + b.width * 0.55, b.y + b.height * 0.06)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.98, b.y + b.height * 0.45, { steps: 8 })
    await page.mouse.up()

    await page.locator(chartB).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box2 = await page.locator(chartB).boundingBox()
    expect(box2).not.toBeNull()
    await page.mouse.click(box2!.x + box2!.width * 0.75, box2!.y + box2!.height * 0.25,
      { button: 'right' })
    await expect(page.locator('[data-menu-open-subset]')).toBeVisible({ timeout: 20_000 })
    await page.locator('[data-menu-view-data]').click()

    const q = await deepLinkQuery(urls)
    expect(q.get('tab')).toBe('view')
    expect(q.get('param')).toBe('KELVIN_VIN')
    expect(Number(q.get('fileId'))).toBeGreaterThan(0)
    expect(q.get('serial')).toBe('4')
    expect(q.get('serialCol')).toBe('Serial_No')
    // 点级深链：同一 serial 跨 Site 时带 site 双键，数据页按 (serial, site) 定位
    expect(q.get('site')).toBe('2')
    expect(q.get('siteCol')).toBe('Site_No')
  })
})

/**
 * 直接深链（不经图表）：160 行夹具，目标 `Serial_No=150`。
 *
 * 与上面「图表选区 → 深链」的分工：那条证明入口接线，这条只压 Task 13 的定位本体。
 * 夹具**必须跨块**才承重：默认 `page_size=100` 时第 150 行是第 2 块，而 IRM 在块加载前
 * 就用占位 RowNode 铺好了索引区间 ⇒ 旧判据（node 非空即 flash + 成功 toast）在这里
 * 会「高亮没发生却报成功」。夹具只有 6 行时「行可见」零滚动也成立，判据对这条 bug 是瞎的。
 */
const BIG_PREFIX = 'e2e_goto_deep_'
const BIG_ROWS = 160
const BIG_TARGET = 150

function bigCsv(): string {
  const rows = Array.from({ length: BIG_ROWS }, (_, i) => {
    const n = i + 1
    return `${n},1,${n},1,TRUE,1,0,0,None,4.1,10,1.0,3.3,`
  })
  return [
    'CTA8280F,',
    'Device Name,TEST_DEVICE,',
    '[Data]',
    'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,KELVIN_VIN,VCC,',
    'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,V,',
    'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,3,',
    'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,3.6,',
    ...rows,
    '',
  ].join('\n')
}

/** 按整名精确匹配取 DataFile id（深链 URL 要真实 id；列表里还有别的用例的文件，不能取第一个）。 */
async function fileIdByName(page: Page, name: string): Promise<number> {
  const token = await page.evaluate(() => localStorage.getItem('access_token'))
  const resp = await page.request.get('/api/v1/files/?page_size=9999', {
    headers: { Authorization: `Bearer ${token}` }, failOnStatusCode: false,
  })
  expect(resp.ok()).toBeTruthy()
  const body = await resp.json()
  const rows: Array<{ id: number; filename: string }> =
    Array.isArray(body) ? body : (body.results ?? [])
  const hit = rows.find((f) => f.filename === name)
  expect(hit, `文件 ${name} 应已入库`).toBeTruthy()
  return hit!.id
}

test.describe('查看数据直接深链（跨块定位）', { tag: ['@p1', '@analysis'] }, () => {
  test.describe.configure({ mode: 'serial' })

  let bigName = ''
  let bigPath = ''
  let bigId = 0

  test.beforeAll(async ({ browser }) => {
    bigName = `${BIG_PREFIX}${Date.now()}.csv`
    bigPath = path.join(os.tmpdir(), bigName)
    fs.writeFileSync(bigPath, bigCsv(), 'utf-8')
    const page = await browser.newPage()
    await gotoApp(page, '/data')
    await page.locator('button').filter({ hasText: '上传文件' }).click()
    await uploadFile(page, bigPath)
    await expect(page.getByText(/上传成功/).first()).toBeVisible({ timeout: 60_000 })
    bigId = await fileIdByName(page, bigName)
    await page.close()
  })

  test.afterAll(async ({ browser }) => {
    cleanupQuiet(bigPath)
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    const page = await ctx.newPage()
    await loginAs(page, 'admin')
    await deleteFilesByNameQuiet(page, BIG_PREFIX)
    await ctx.close()
  })

  test('第 150 行：首包带定位 → 真滚过去的行可见 → 成功 toast → query 清空', async ({ page }) => {
    // 首包定位请求由**导航自身**触发 ⇒ 监听必须注册在 goto 之前（lessons R2④）
    const locateReq = page.waitForRequest(
      (r) => r.url().includes('/browse/') && r.url().includes('locate_serial=150'),
      { timeout: 30_000 },
    )
    await gotoApp(
      page,
      `/data?tab=view&fileId=${bigId}&serial=${BIG_TARGET}&serialCol=Serial_No&param=KELVIN_VIN`,
    )
    const reqUrl = new URL((await locateReq).url())
    expect(reqUrl.searchParams.get('locate_serial')).toBe(String(BIG_TARGET))
    expect(reqUrl.searchParams.get('locate_serial_col')).toBe('Serial_No')
    expect(reqUrl.searchParams.get('page')).toBe('1')
    // 判据自证：目标行必须落在首块之后，否则这条用例退回「零滚动也可见」的空转
    expect(Number(reqUrl.searchParams.get('page_size'))).toBeLessThan(BIG_TARGET)

    await expect(page.getByRole('tab', { name: /查看数据/ })).toHaveAttribute('aria-selected', 'true')
    // 成功 toast 现在**只在**「行有数据且已渲染」时弹（isRowReadyForFlash）⇒ 它是 flash 分支的探针
    await expect(page.locator('.view-data-goto-toast')).toContainText(
      `已定位到序列号 ${BIG_TARGET}`, { timeout: 20_000 },
    )
    await expect(
      page.locator('.ag-pinned-left-cols-container .ag-cell[col-id="Serial_No"]')
        .filter({ hasText: new RegExp(`^${BIG_TARGET}$`) }).first(),
    ).toBeVisible({ timeout: 20_000 })
    // 参数列头可见（ensureColumnVisible 的判据）
    await expect(page.locator('.ag-header-cell[col-id="KELVIN_VIN"]')).toBeVisible()
    // 「行可见」得是真滚出来的：30px 行高下第 150 行必然把纵向滚动推到千像素级
    await expect
      .poll(
        () => page.locator('.ag-body-viewport').first().evaluate((el) => el.scrollTop),
        { timeout: 10_000 },
      )
      .toBeGreaterThan(1000)
    // 消费后 query 被 router.replace 清掉：刷新/回退不再重放这条深链
    await expect.poll(
      () => new URL(page.url()).searchParams.get('serial'), { timeout: 10_000 },
    ).toBeNull()
  })
})
