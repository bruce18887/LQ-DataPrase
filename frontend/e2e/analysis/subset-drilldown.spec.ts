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
 * 框选 → 子集直方图面板 / 芯片高亮（接线证明，组合判据在 T1/T2）。
 * 夹具 6 颗 die：KELVIN_VIN [1,1.5,0.5,10,11,12]，限值 [0,2]。
 *  - 直方图右缘框选（触达 overflow 兜底柱）→ hi=null → 子集 {10,11,12} n=3；
 *  - 散点右上框选（锚定轴顶的超界点，D5 WYSIWYG）→ 立即高亮芯片 {4,5,6}，
 *    不建面板；切测试项高亮保持；右键只留「清除高亮」；
 *  - 切参数 → 面板跟随（value_range 首载固化 chips 后对新参数重查；R5 显式例外）；
 *  - 面板关闭 ×：按 id 移除（双面板关一留一）、计数归零后区域整体撤下；
 *  - 选区一次性消费：点「新建子集直方图」即清浮层（只展示一次）；拖拽不触发原生文本选择；
 *  - 子集直方图 inside dataZoom：滚轮缩放 + 拖拽平移（主直方图默认关、保持无缩放）；
 *  - serial 滚轮回归：框选开启态（moveOnMouseMove=false）不影响滚轮缩放（Task 3 只拦 mousedown）。
 * 上传型用例：afterAll 删 DataFile 行（lessons R2③，deleteFilesByNameQuiet）。
 */

const SINGLE = '.single-param-tab'
const PREFIX = 'e2e_subset_'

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

test.describe('框选子集直方图', { tag: ['@p1', '@analysis'] }, () => {
  // 共享夹具（beforeAll 上传一次）：必须串行，否则 fullyParallel 下多 worker 的
  // afterAll 按前缀整表删会误杀兄弟 worker 的在测夹具（同账号清理教训）。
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
    // storageState 必须显式清空：browser.newPage()/newContext() 会继承 P1 的
    // admin.json 登录态，token 有效期内 /login 被守卫弹回 /dashboard，loginAs
    // 找不到登录表单必挂（同 serial-no-column.spec.ts:119 的约定）。
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    const page = await ctx.newPage()
    await loginAs(page, 'admin')
    await deleteFilesByNameQuiet(page, PREFIX)
    await ctx.close()
  })

  async function openAnalysis(page: import('@playwright/test').Page) {
    await gotoApp(page, '/analysis')
    await selectAnalysisFile(page, filename)
    await expect(page.getByRole('tab', { name: /单文件分析/ })).toBeVisible({ timeout: 20_000 })
    await waitLoadingGone(page.locator(SINGLE))
    await selectParam(page, 'KELVIN_VIN')
    await waitLoadingGone(page.locator(SINGLE))
  }

  /** 在容器盒内按分数坐标拖拽（起点可在标题留白，spec §5.3）。 */
  async function drag(page: import('@playwright/test').Page, sel: string,
                      fx0: number, fy0: number, fx1: number, fy1: number) {
    // dock 行高可超过视口（实测 .chart-b 高 750 > 720），不滚动时分数 y 会落到
    // 折叠线以下，鼠标事件打在 <html> 背景上 → zrender/contextmenu 都不触发。
    // 先把图滚到视口顶部再取盒，保证拖拽与右键落点可见。
    await page.locator(sel).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box = await page.locator(sel).boundingBox()
    expect(box).not.toBeNull()
    const b = box!
    const x0 = b.x + b.width * fx0
    const y0 = b.y + b.height * fy0
    const x1 = b.x + b.width * fx1
    const y1 = b.y + b.height * fy1
    await page.mouse.move(x0, y0)
    await page.mouse.down()
    await page.mouse.move(x1, y1, { steps: 8 })
    await page.mouse.up()
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }
  }

  /** 应用滚动发生在内层容器（非 window）：把目标顶滚到视口 y，避开 sticky 顶栏。 */
  async function scrollToPanelTop(page: import('@playwright/test').Page, sel: string, y = 150) {
    await page.evaluate(([s, yy]) => {
      const el = document.querySelector(s) as HTMLElement
      el.scrollIntoView({ block: 'start' })
      let n: HTMLElement | null = el.parentElement
      while (n && n !== document.body) {
        const oy = getComputedStyle(n).overflowY
        if (oy === 'auto' || oy === 'scroll') { n.scrollTop -= yy; return }
        n = n.parentElement
      }
      window.scrollBy(0, -yy)
    }, [sel, y] as [string, number])
  }

  /** 读图表 inside dataZoom 窗口；缺席/空返回 null（主直方图默认关缩放）。 */
  function zoomWindow(host: import('@playwright/test').Locator) {
    return host.evaluate((el: any) => {
      const dz = el.__echartsInstance__?.getOption?.()?.dataZoom
      if (!Array.isArray(dz) || dz.length === 0) return null
      return { start: dz[0].start as number, end: dz[0].end as number, pan: dz[0].moveOnMouseMove as boolean }
    })
  }

  /** 在容器盒内分数坐标处滚轮：inside dataZoom 只在 grid 内响应滚轮，落点须在绘图区。 */
  async function wheelAt(page: import('@playwright/test').Page, sel: string,
                         fx: number, fy: number, deltaY: number) {
    await page.locator(sel).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box = await page.locator(sel).boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + box!.width * fx, box!.y + box!.height * fy)
    await page.mouse.wheel(0, deltaY)
  }

  /**
   * 菜单可见性硬化（T2-M1 遗留）：3-slot 负载下右键菜单渲染偶发超过默认 10s
   * expect 超时（独占复跑绿 = 负载抖动，非产品缺陷）。先等 attached 再放宽
   * visible 到 20s——只放宽等待窗口，不放宽判据：菜单仍必须真可见，
   * 菜单项计数仍按精确值断言（toHaveCount(0) 等不放宽）。
   */
  async function expectMenuVisible(page: import('@playwright/test').Page) {
    const menu = page.locator('[data-chart-context-menu]')
    await expect(menu).toBeAttached({ timeout: 20_000 })
    await expect(menu).toBeVisible({ timeout: 20_000 })
  }

  test('直方图框选 → 右键新建子集面板（n=3，CPK 非空）', async ({ page }) => {
    await openAnalysis(page)
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))

    const respPromise = page.waitForResponse(
      (r) => r.url().includes('/analysis/histogram/')
        && r.request().method() === 'POST'
        && r.request().postData()?.includes('"kind":"value_range"') === true
        && r.status() < 500,
      { timeout: 20_000 },
    )
    // 右缘 82%→97%：触达 overflow 兜底柱 → hi=null；lo≈1.7+ 排除限内点。
    // 先清掉前置交互（选参数等）可能残留的选区，隔离出「本次拖拽产生的选区」。
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    const { cx, cy } = await drag(page, `${SINGLE} [data-chart-key="hist"] .chart-b`, 0.82, 0.5, 0.97, 0.5)
    // 光标 bug：框选拖拽后不得留下任何浏览器选区——文本选择与插入光标都算。
    //  - toString 守文本选择（brief 判据）；
    //  - rangeCount 守折叠插入光标：headless 实测 caret 被浏览器塞进参数选择器
    //    el-select 的隐藏 input（焦点可编辑节点），且拖拽移动期间会反复重放；
    //    toString() 恒为空抓不到，须用 rangeCount 判。
    const sel = await page.evaluate(() => {
      const s = window.getSelection()
      return { text: s?.toString() ?? '', rangeCount: s?.rangeCount ?? 0 }
    })
    expect(sel.text, '框选拖拽不得触发原生文本选择').toBe('')
    expect(sel.rangeCount, '框选拖拽不得留下插入光标').toBe(0)
    await page.mouse.click(cx, cy, { button: 'right' })
    await expectMenuVisible(page)
    await page.locator('[data-menu-create-subset]').click()
    // 选区在创建时刻被消费：浮层立即消失（只展示一次）
    await expect(page.locator('.chart-brush-overlay')).toHaveCount(0)
    const resp = await respPromise
    expect(resp.request().postData()).toContain('"hi":null')

    const panel = page.locator('[data-subset-panel]')
    await expect(panel).toHaveCount(1)
    await expect(panel).toHaveAttribute('data-subset-n', '3', { timeout: 15_000 })
    await expect(panel.locator('.stat-item', { hasText: 'CPK' })).toBeVisible()
    await expect(panel.locator('.stat-item', { hasText: 'CPK' }).locator('.stat-value')).not.toHaveText('-')
  })

  /** 读 serial 图高亮态：叠加系列点集（realSerial）、底层 site 系列透明度、当前标题。 */
  function highlightState(host: import('@playwright/test').Locator) {
    return host.evaluate((el: any) => {
      const opt = el.__echartsInstance__?.getOption?.()
      const series = opt?.series ?? []
      const hl = series.filter((s: any) => s.name === '高亮芯片')
      const sites = series.filter((s: any) => /^Site /.test(s.name))
      return {
        title: (opt?.title?.[0]?.text ?? '') as string,
        hlPoints: hl.flatMap((s: any) => s.data ?? []).map((p: any) => p.realSerial) as (number | string)[],
        siteOpacities: sites.map((s: any) => (s.itemStyle?.opacity ?? 1) as number),
      }
    })
  }

  test('散点框选 → 芯片高亮（不建面板，跨参数保持）', async ({ page }) => {
    await openAnalysis(page)
    // EP 原生 input.el-checkbox__original 为 0×0 隐藏态，getByRole('checkbox').check()
    // 点不到；走 helpers 的 ensureChartToggles 点可见的 .el-checkbox 标签并收敛到「开」。
    await ensureChartToggles(page, { serial: true })
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="serial"]`))

    // 右上矩形：x 55%→98% 覆盖 serial 4/5/6；y 从标题留白到 grid 40% 覆盖轴顶锚定点
    await drag(page, `${SINGLE} [data-chart-key="serial"] .chart-b`, 0.55, 0.06, 0.98, 0.45)
    // mouseup 即消费：不建子集面板、浮层只闪一次（高亮接管，无残留选区浮层）
    await expect(page.locator('[data-subset-panel]')).toHaveCount(0)
    await expect(page.locator('.chart-brush-overlay')).toHaveCount(0)

    const host = page.locator(`${SINGLE} .serial-chart-wrapper div[_echarts_instance_]`)
    // 叠加系列 3 点 + 底层 site 系列降透明（≤0.25）
    await expect.poll(async () => {
      const s = await highlightState(host)
      return { n: s.hlPoints.length, dim: s.siteOpacities.length > 0 && s.siteOpacities.every((o) => o <= 0.25) }
    }, { timeout: 15_000 }).toEqual({ n: 3, dim: true })
    // 钉身份：必须是超界的 {4,5,6}，不是反选的 {1,2,3}
    const st = await highlightState(host)
    expect([...st.hlPoints].sort((a, b) => Number(a) - Number(b))).toEqual([4, 5, 6])

    // 切测试项高亮保持（R5 显式例外）：同一批 die 在 VCC 图上重画。
    // 标题含 VCC 钉住「读的是新参数的图」，防止旧图残留造成假绿。
    await selectParam(page, 'VCC')
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="serial"]`))
    await expect.poll(async () => {
      const s = await highlightState(host)
      return { vcc: s.title.includes('VCC'), n: s.hlPoints.length }
    }, { timeout: 15_000 }).toEqual({ vcc: true, n: 3 })
    const st2 = await highlightState(host)
    expect([...st2.hlPoints].sort((a, b) => Number(a) - Number(b))).toEqual([4, 5, 6])

    // 右键菜单只留「清除高亮」：无「新建子集直方图」。先把图滚回视口再取落点
    // （selectParam 会把页面滚到顶部参数选择器，旧拖拽坐标可能已出视口）。
    const chartB = page.locator(`${SINGLE} [data-chart-key="serial"] .chart-b`)
    await chartB.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box = await chartB.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.click(box!.x + box!.width * 0.75, box!.y + box!.height * 0.25, { button: 'right' })
    await expectMenuVisible(page)
    await expect(page.locator('[data-menu-create-subset]')).toHaveCount(0)
    const clearItem = page.locator('[data-menu-clear-highlight]')
    await expect(clearItem).toBeVisible()
    await clearItem.click()
    // 清除后：叠加系列消失（或 0 点）、底层透明度恢复 > 0.25
    await expect.poll(async () => {
      const s = await highlightState(host)
      return { n: s.hlPoints.length, bright: s.siteOpacities.length > 0 && s.siteOpacities.every((o) => o > 0.25) }
    }, { timeout: 15_000 }).toEqual({ n: 0, bright: true })
  })

  test('切参数 → 面板跟随（chips 固化）', async ({ page }) => {
    await openAnalysis(page)
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
    const { cx, cy } = await drag(page, `${SINGLE} [data-chart-key="hist"] .chart-b`, 0.82, 0.5, 0.97, 0.5)
    await page.mouse.click(cx, cy, { button: 'right' })
    await page.locator('[data-menu-create-subset]').click()
    const panel = page.locator('[data-subset-panel]')
    await expect(panel).toHaveCount(1)
    // 等首载落地：result 与「value_range 固化成 chips」同帧写入，
    // n=3 可见即固化已完成，此后切参数才会走 chips 重查而非冻结。
    await expect(panel).toHaveAttribute('data-subset-n', '3', { timeout: 15_000 })

    // 切参数须以 chips 对 VCC 重查（R2①：waitForResponse 先于触发动作注册）。
    // 主图 histogram 请求体不带 selection 字段，"kind":"chips" 只会命中子集重查。
    // 需求 4：点级身份优先——固化产物必须是 chips（不是 serial 级的 serials），
    // 否则同一 serial 跨 Site 的另外几行会被一并带进子集。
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
    // 钉身份：必须是首载固化的 Site2 三颗 {4,5,6}，不是重新框选，也不是 serial 级展开
    const sel = JSON.parse(resp.request().postData() || '{}').selection
    expect(sel.kind).toBe('chips')
    expect(sel.site_col).toBe('Site_No')
    expect(sel.chips.map((c: { site: unknown; serial: unknown }) => ({
      site: Number(c.site), serial: Number(c.serial),
    }))).toEqual([
      { site: 2, serial: 4 }, { site: 2, serial: 5 }, { site: 2, serial: 6 },
    ])

    await waitLoadingGone(page.locator(SINGLE))
    // 面板不清空：同 3 颗 die 对 VCC 查（夹具 VCC[4..6]=[3.3,3.2,3.3] 均在限内 → n=3），
    // 标题跟随新参数并显示芯片颗数（点级身份按芯片计）
    await expect(panel).toHaveCount(1)
    await expect(panel).toHaveAttribute('data-subset-n', '3', { timeout: 15_000 })
    const title = panel.locator('.subset-panel__title')
    await expect(title).toContainText('VCC 子集')
    await expect(title).toContainText('3 颗芯片')
  })

  test('面板关闭按钮 × → 按 id 移除，计数归零（区域整体撤下）', async ({ page }) => {
    await openAnalysis(page)
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
    const histB = `${SINGLE} [data-chart-key="hist"] .chart-b`
    // 连建两张面板（选区创建即消费，第二次拖拽重新框选同一值域）。
    // 双面板才能钉住 remove(id) 是「按 id 移除」而不是 clearAll()。
    for (let i = 0; i < 2; i++) {
      const { cx, cy } = await drag(page, histB, 0.82, 0.5, 0.97, 0.5)
      await page.mouse.click(cx, cy, { button: 'right' })
      await expectMenuVisible(page)
      await page.locator('[data-menu-create-subset]').click()
      await expect(page.locator('.chart-brush-overlay')).toHaveCount(0)
    }
    const panels = page.locator('[data-subset-panel]')
    await expect(panels).toHaveCount(2)
    await expect(panels.nth(1)).toHaveAttribute('data-subset-n', '3', { timeout: 15_000 })

    // 关第一张：剩 1 张，且必须是 id=2 那张（精确身份，不是「还剩一张就行」）
    await panels.nth(0).getByRole('button', { name: '关闭子集面板' }).click()
    await expect(panels).toHaveCount(1)
    await expect(panels.first()).toHaveAttribute('data-subset-id', '2')
    // 关第二张：计数归零，区域 v-if 整体撤下（不是隐藏）
    await panels.first().getByRole('button', { name: '关闭子集面板' }).click()
    await expect(panels).toHaveCount(0)
    await expect(page.locator('[data-subset-area]')).toHaveCount(0)
    // 关面板不得波及主直方图
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
  })

  test('夜间主题：右键菜单可见可读', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('theme', 'night'))
    await openAnalysis(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'night')
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
    const { cx, cy } = await drag(page, `${SINGLE} [data-chart-key="hist"] .chart-b`, 0.82, 0.5, 0.97, 0.5)
    await page.mouse.click(cx, cy, { button: 'right' })
    const menu = page.locator('[data-chart-context-menu]')
    await expectMenuVisible(page)
    const item = menu.locator('[data-menu-create-subset]')
    await expect(item).toBeVisible()
    // night 下菜单文字不得是纯黑（var(--text) 应提亮），否则深底不可读
    const color = await item.evaluate((el) => getComputedStyle(el).color)
    expect(color).not.toBe('rgb(0, 0, 0)')

    // 高亮菜单（serial 框选 → 右键「清除高亮」）：night 下同样不得纯黑
    await ensureChartToggles(page, { serial: true })
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="serial"]`))
    const { cx: sx, cy: sy } = await drag(page, `${SINGLE} [data-chart-key="serial"] .chart-b`, 0.55, 0.06, 0.98, 0.45)
    await page.mouse.click(sx, sy, { button: 'right' })
    await expectMenuVisible(page)
    const hlItem = page.locator('[data-menu-clear-highlight]')
    await expect(hlItem).toBeVisible()
    const hlColor = await hlItem.evaluate((el) => getComputedStyle(el).color)
    expect(hlColor).not.toBe('rgb(0, 0, 0)')
  })

  // 回归排在缩放用例之前：serial 模式一红后续全 skip，RED 轮要先拿到「回归绿」信号。
  test('serial 图滚轮缩放不受框选 preventDefault 影响（回归）', async ({ page }) => {
    await openAnalysis(page)
    await ensureChartToggles(page, { serial: true })
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="serial"]`))

    const host = page.locator(`${SINGLE} .serial-chart-wrapper div[_echarts_instance_]`)
    const before = await zoomWindow(host)
    expect(before).not.toBeNull()
    expect(before!.start, '初始窗口应为全量').toBe(0)
    // 钉住「框选开启态」：moveOnMouseMove=false（拖拽让位框选），滚轮缩放仍须可用。
    // Task 3 的 preventDefault 只拦 compat mousedown、不拦 wheel——本用例钉这一点。
    expect(before!.pan, 'serial 框选开启态应关闭拖拽平移').toBe(false)

    await wheelAt(page, `${SINGLE} [data-chart-key="serial"] .serial-canvas`, 0.5, 0.5, -240)
    await expect.poll(async () => (await zoomWindow(host))?.start ?? -1, { timeout: 10_000 }).toBeGreaterThan(0)
    // 收窄判据：滚轮放大必须使 end 离开 100——区分「真缩放」与「仅平移/start 漂移」
    const after = await zoomWindow(host)
    expect(after!.end, '滚轮放大应收窄窗口（end < 100）').toBeLessThan(100)
  })

  test('子集直方图滚轮缩放 + 拖拽平移（主直方图保持无缩放）', async ({ page }) => {
    await openAnalysis(page)
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))

    // 复用既有流程建面板：右缘框选 → 右键 → 新建子集（n=3）
    const { cx, cy } = await drag(page, `${SINGLE} [data-chart-key="hist"] .chart-b`, 0.82, 0.5, 0.97, 0.5)
    await page.mouse.click(cx, cy, { button: 'right' })
    await page.locator('[data-menu-create-subset]').click()
    const panel = page.locator('[data-subset-panel]')
    await expect(panel).toHaveCount(1)
    await expect(panel).toHaveAttribute('data-subset-n', '3', { timeout: 15_000 })

    const subSel = '[data-subset-panel] .histogram-chart-wrapper .chart-container'
    const subHost = page.locator(subSel)
    const mainHost = page.locator(`${SINGLE} [data-chart-key="hist"] .histogram-chart-wrapper .chart-container`)
    // 主图不传 enable-data-zoom ⇒ dataZoom 缺席或空（prop 默认关）
    expect(await zoomWindow(mainHost), '主直方图应保持无缩放').toBeNull()

    // 滚轮缩放：deltaY=-240 放大，窗口 start 离开 0。子图不传 enable-selection ⇒
    // brush 不绑 mousedown，与 inside dataZoom 无冲突。
    await wheelAt(page, subSel, 0.5, 0.5, -240)
    await expect.poll(async () => (await zoomWindow(subHost))?.start ?? -1, { timeout: 10_000 }).toBeGreaterThan(0)
    const zoomed = await zoomWindow(subHost)
    expect(zoomed).not.toBeNull()
    // 收窄判据：滚轮放大必须使 end 离开 100（光 start>0 抓不到「只平移不缩放」）
    expect(zoomed!.end, '滚轮放大应收窄窗口（end < 100）').toBeLessThan(100)

    // 拖拽平移：向左拖 ⇒ 窗口右移，start 继续增大（子图 brush 关，拖拽是平移不是框选）
    await drag(page, subSel, 0.65, 0.5, 0.35, 0.5)
    await expect.poll(async () => {
      const w = await zoomWindow(subHost)
      return w != null && w.start > zoomed!.start
    }, { timeout: 10_000 }).toBe(true)
    // 交互不得把选区浮层带回来（brush 未绑定的可观察侧面）
    await expect(page.locator('[data-subset-panel] .chart-brush-overlay')).toHaveCount(0)

    // 交互后主图仍无 dataZoom
    expect(await zoomWindow(mainHost), '交互后主直方图仍不应有缩放').toBeNull()
  })

  test('拖拽手柄重排面板（⠿ 拖到目标面板 → move 语义）', async ({ page }) => {
    // 高视口：两个子集行需同屏，拖拽落点才够得着
    await page.setViewportSize({ width: 1400, height: 1200 })
    await openAnalysis(page)
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
    const histB = `${SINGLE} [data-chart-key="hist"] .chart-b`
    // 连建两张面板（同值域），钉住重排是「按 id 移动」而非重建
    for (let i = 0; i < 2; i++) {
      const { cx, cy } = await drag(page, histB, 0.82, 0.5, 0.97, 0.5)
      await page.mouse.click(cx, cy, { button: 'right' })
      await expectMenuVisible(page)
      await page.locator('[data-menu-create-subset]').click()
      await expect(page.locator('.chart-brush-overlay')).toHaveCount(0)
    }
    const panels = page.locator('[data-subset-panel]')
    await expect(panels).toHaveCount(2)
    await expect(panels.nth(1)).toHaveAttribute('data-subset-n', '3', { timeout: 15_000 })
    // 每张面板一个手柄（用户反馈「看不到拖动手柄」的回归钉）
    await expect(page.locator('[data-subset-grip]')).toHaveCount(2)
    expect(await panels.evaluateAll((els) => els.map((e) => e.getAttribute('data-subset-id')))).toEqual(['1', '2'])

    // 拖第一张手柄到第二张面板中心 → move(1,2) → 顺序 [2,1]
    const grip = panels.nth(0).locator('[data-subset-grip]')
    // 确定性滚动：第一张面板顶放到 y=150（避开 sticky 顶栏），第二张中心仍在 1200 视口内
    await scrollToPanelTop(page, '[data-subset-panel]', 150)
    const gb = await grip.boundingBox()
    const tb = await panels.nth(1).boundingBox()
    expect(gb).not.toBeNull()
    expect(tb).not.toBeNull()
    await page.mouse.move(gb!.x + gb!.width / 2, gb!.y + gb!.height / 2)
    await page.mouse.down()
    await page.mouse.move(tb!.x + tb!.width / 2, tb!.y + tb!.height / 2, { steps: 12 })
    await page.mouse.up()

    await expect.poll(
      async () => (await panels.evaluateAll((els) => els.map((e) => e.getAttribute('data-subset-id')))).join(','),
      { timeout: 10_000 },
    ).toBe('2,1')
  })

  test('子集可拖到直方图同排（左右并排），且 guest 不进持久化', async ({ page }) => {
    // 高视口 + 关掉序列行：hist 行(780) + 子集行头部需同屏，真实指针拖拽才够得着
    await page.setViewportSize({ width: 1400, height: 1600 })
    await openAnalysis(page)
    await ensureChartToggles(page, { serial: false })
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
    const { cx, cy } = await drag(page, `${SINGLE} [data-chart-key="hist"] .chart-b`, 0.82, 0.5, 0.97, 0.5)
    await page.mouse.click(cx, cy, { button: 'right' })
    await expectMenuVisible(page)
    await page.locator('[data-menu-create-subset]').click()
    const panel = page.locator('[data-subset-panel]')
    await expect(panel).toHaveCount(1)
    await expect(panel).toHaveAttribute('data-subset-n', '3', { timeout: 15_000 })
    // hist 顶放到 y=60：hist 右半落点(~450)与子集手柄(~860)同屏（1600 视口）
    await scrollToPanelTop(page, `${SINGLE} [data-chart-key="hist"]`, 60)

    // 拖子集手柄到直方图右半 → dir=right → 两者同排并排
    const grip = panel.locator('[data-subset-grip]')
    const gb = await grip.boundingBox()
    const hb = await page.locator(`${SINGLE} [data-chart-key="hist"]`).boundingBox()
    expect(gb).not.toBeNull()
    expect(hb).not.toBeNull()
    await page.mouse.move(gb!.x + gb!.width / 2, gb!.y + gb!.height / 2)
    await page.mouse.down()
    await page.mouse.move(hb!.x + hb!.width * 0.9, hb!.y + hb!.height * 0.5, { steps: 12 })
    await page.mouse.up()

    await expect.poll(async () => page.evaluate(() => {
      const h = document.querySelector('[data-chart-key="hist"]')
      const s = document.querySelector('[data-subset-panel]')
      return !!h && !!s && h.closest('.chart-dock__row') === s.closest('.chart-dock__row')
    }), { timeout: 10_000 }).toBe(true)

    // guest 会话级：localStorage 布局存档不得携带 subset:（R5/D4 账号记忆契约）
    const stored = await page.evaluate(() => localStorage.getItem('lqdp-analysis-chart-layout'))
    if (stored) {
      const rows = JSON.parse(stored).rows as string[][]
      expect(rows.flat().some((k) => k.startsWith('subset:')), 'guest 不得进持久化').toBe(false)
    }
  })

  test('选区无数据 → 中性空态（el-empty，无重试按钮、无错误横幅）', async ({ page }) => {
    await openAnalysis(page)
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
    const histHost = `${SINGLE} [data-chart-key="hist"] .histogram-chart-wrapper .chart-container`
    // 夹具 KELVIN_VIN=[1,1.5,0.5,10,11,12]：0.75~0.85 是无数据空档（远离 overflow 兜底柱）。
    // 用 echarts convertToPixel 把空档值精确映射成像素再框选，不靠轴几何猜测。
    // 先把图滚进视口：直方图 grid 可高于 720 视口，不滚动时 grid 中线落在折叠线以下，
    // 鼠标事件打在 <html> 背景上 → zrender mousedown 不触发 → 选区建不起来（同 drag helper）。
    await page.locator(histHost).evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const coords = await page.locator(histHost).evaluate((el) => {
      const chart = (el as any).__echartsInstance__
      const r = el.getBoundingClientRect()
      const g = chart.getModel().getComponent('grid', 0).coordinateSystem.getRect()
      const x0 = chart.convertToPixel({ xAxisIndex: 0 }, 0.75) as number
      const x1 = chart.convertToPixel({ xAxisIndex: 0 }, 0.85) as number
      return { x0: r.left + x0, x1: r.left + x1, y: r.top + g.y + g.height / 2 }
    })
    await page.mouse.move(coords.x0, coords.y)
    await page.mouse.down()
    await page.mouse.move(coords.x1, coords.y, { steps: 8 })
    await page.mouse.up()
    await page.mouse.click((coords.x0 + coords.x1) / 2, coords.y, { button: 'right' })
    await expectMenuVisible(page)
    await page.locator('[data-menu-create-subset]').click()

    const panel = page.locator('[data-subset-panel]')
    await expect(panel).toHaveCount(1)
    // 空态文案可见；重试按钮与错误横幅都不得出现（用户反馈「没数据时重试不需要」）
    await expect(panel.locator('.el-empty__description')).toContainText('选区内无有效数值数据', { timeout: 15_000 })
    await expect(panel.getByRole('button', { name: '重试' })).toHaveCount(0)
    await expect(panel.locator('[data-testid="error-banner"]')).toHaveCount(0)
    await expect(panel).toHaveAttribute('data-subset-n', '')
  })

  test('子图展示 → 后开启 serial 即高亮其芯片；关子图才取消', async ({ page }) => {
    await openAnalysis(page)
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
    // 建子集（overflow → 固化 chips {site2: 4,5,6}），此时 serial 尚未开启
    const { cx, cy } = await drag(page, `${SINGLE} [data-chart-key="hist"] .chart-b`, 0.82, 0.5, 0.97, 0.5)
    await page.mouse.click(cx, cy, { button: 'right' })
    await expectMenuVisible(page)
    await page.locator('[data-menu-create-subset]').click()
    const panel = page.locator('[data-subset-panel]')
    await expect(panel).toHaveAttribute('data-subset-n', '3', { timeout: 15_000 })

    // 子图展示后才开启 serial：高亮应立即出现（无需重新框选）
    await ensureChartToggles(page, { serial: true })
    await waitLoadingGone(page.locator(SINGLE))
    await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="serial"]`))
    const host = page.locator(`${SINGLE} .serial-chart-wrapper div[_echarts_instance_]`)
    await expect.poll(async () => {
      const s = await highlightState(host)
      return { n: s.hlPoints.length, dim: s.siteOpacities.length > 0 && s.siteOpacities.every((o) => o <= 0.25) }
    }, { timeout: 15_000 }).toEqual({ n: 3, dim: true })
    const st = await highlightState(host)
    expect([...st.hlPoints].sort((a, b) => Number(a) - Number(b))).toEqual([4, 5, 6])

    // 关掉子图 → 高亮取消（叠加层消失）
    await panel.getByRole('button', { name: '关闭子集面板' }).click()
    await expect(panel).toHaveCount(0)
    await expect.poll(async () => (await highlightState(host)).hlPoints.length, { timeout: 10_000 }).toBe(0)
  })
})
