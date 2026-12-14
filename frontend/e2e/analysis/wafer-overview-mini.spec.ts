import { test, expect, type Locator, type Page } from '@playwright/test'
import { gotoApp } from '../helpers/nav'
import { pickTabFile } from '../helpers/params'
import { expectChartRendered } from '../helpers/charts'

/**
 * 晶圆图角落常驻的全局缩略图（2026-12-08 spec §8）：概览 + 可拖动导航。
 *
 * 判据分工（testing-gates §2 冲突裁决）：
 * - 纯几何（窗口→像素框、拖动位移→百分比、点击居中）已由 T2
 *   `frontend/test/unit/waferOverview*.spec.ts` 钉住，这里**不**逐组合重算；
 * - 本文件只证明接线：主图 dispatchAction 缩窗 → 缩略图视窗框 rect 跟着缩且位置正确；
 *   缩略图里拖动/框外点击 → 主图 `dataZoom` start/end 按方向与幅度变化；
 *   暗/亮主题下缩略图都在。
 *
 * 坐标口径与主图同一套：`0–100` 对应两轴数据范围；主图 y 轴未 inverse，
 * 而缩略图屏幕 y 向下为正 ⇒ 下拖（dy>0）对应 yStart/yEnd **减小**（框随指针下移）。
 */

/** 唯一带 Wafer 坐标的种子 CP 文件（同 wafermap-redesign） */
const FILE_SUBSTR = 'BN281R3CYCAA'

interface WaferScopes {
  panel: Locator
  /** 主图（图表卡里直接挂 _echarts_instance_ 的那一层，缩略图内部那层不算） */
  chart: Locator
  /** 缩略图容器（定位/可见性契约锚） */
  mini: Locator
  /** 缩略图内部的 ECharts 容器（读 graphic / 取像素坐标用） */
  miniChart: Locator
}

async function enterWafer(page: Page, navigate = true): Promise<WaferScopes> {
  if (navigate) await gotoApp(page, '/analysis')
  await page.getByRole('tab', { name: /晶圆图/ }).click()
  await pickTabFile(page, 'wafer', FILE_SUBSTR)
  const loadBtn = page.locator('button').filter({ hasText: '加载晶圆图' })
  await expect(loadBtn).toBeEnabled({ timeout: 120_000 })
  // R2④：waitForResponse 必须先于触发点击注册
  const respPromise = page.waitForResponse(
    (r) => r.url().includes('/analysis/wafer_map/') && r.request().method() === 'POST',
    { timeout: 180_000 },
  )
  await loadBtn.click()
  expect((await respPromise).status()).toBe(200)
  const panel = page.getByRole('tabpanel', { name: /晶圆图/ })
  await expect(panel.locator('[data-wafer-stat-table]')).toBeVisible({ timeout: 30_000 })
  const chart = panel.locator('.wafer-chart-wrap > div[_echarts_instance_]')
  const mini = panel.getByTestId('wafer-overview-mini')
  await expect(mini).toBeVisible({ timeout: 15_000 })
  return { panel, chart, mini, miniChart: mini.locator('.wafer-overview-chart') }
}

/**
 * useChart 把实例挂在容器 DOM 上供调试/测试读 option。先等它出现再读：
 * `expect.poll` 只重试断言、不重试异常，实例未就绪时读 option 会直接抛。
 */
function hasEchartsInstance(scope: Locator) {
  return scope.evaluate((el: any) => !!el.__echartsInstance__)
}

interface ZoomState {
  xStart: number
  xEnd: number
  yStart: number
  yEnd: number
}

/** 读主图 dataZoom（ids 是产品契约：主图与缩略图导航都按这两只 id dispatch） */
function readZoom(chart: Locator): Promise<ZoomState> {
  return chart.evaluate((el: any) => {
    const dz = (el.__echartsInstance__.getOption().dataZoom ?? []) as any[]
    const find = (id: string) => dz.find((d) => d.id === id)
    const x = find('wafer-zoom-x')
    const y = find('wafer-zoom-y')
    if (!x || !y) {
      throw new Error(`主图 dataZoom 少了 wafer-zoom-x/y：${JSON.stringify(dz.map((d) => d.id))}`)
    }
    return { xStart: x.start, xEnd: x.end, yStart: y.start, yEnd: y.end }
  })
}

interface MiniRect {
  /** 视窗框 shape（相对缩略图内区坐标） */
  x: number
  y: number
  width: number
  height: number
  /** 缩略图容器（ECharts 挂载层）的像素尺寸 */
  boxW: number
  boxH: number
}

/**
 * 读缩略图视窗框。graphic 在 ECharts 内部被预处理成
 * `[{elements: [{shape…}]}]`（component/graphic/install.js 的 preprocessor），
 * 但 getOption 的形态在 array/单对象两派之间有历史差异，这里两种都收。
 */
function readMiniRect(miniChart: Locator): Promise<MiniRect> {
  return miniChart.evaluate((el: any) => {
    const opt = el.__echartsInstance__.getOption()
    const g = opt.graphic
    const groups = Array.isArray(g) ? g : (g ? [g] : [])
    const els = groups.flatMap((gr: any) => (Array.isArray(gr?.elements) ? gr.elements : [gr]))
    const rect: any =
      els.find((e: any) => e?.id === 'wafer-overview-rect')
      ?? els.find((e: any) => e?.type === 'rect')
      ?? els[0]
    const shape = rect?.shape ?? {}
    const box = el.getBoundingClientRect()
    return {
      x: shape.x, y: shape.y, width: shape.width, height: shape.height,
      boxW: box.width, boxH: box.height,
    }
  })
}

/**
 * 视窗框相对**满窗参考框**的比例。满窗时 graphic rect 的 x/y 就是 grid 的像素起点、
 * width/height 就是 grid 尺寸（`rectFromWindow` 的满窗特例），所以直接拿满窗快照当
 * 像素基准——用例里不必复制组件内的 MINI_PAD，产品改 padding 也不会静默漂移。
 */
function ratiosIn(rect: MiniRect, grid: MiniRect) {
  return {
    left: (rect.x - grid.x) / grid.width,
    top: (rect.y - grid.y) / grid.height,
    width: rect.width / grid.width,
    height: rect.height / grid.height,
  }
}

test.describe('@p1 晶圆图全局缩略图', { tag: ['@p1', '@analysis'] }, () => {
  test('缩窗/拖动/框外点击都驱动主图 dataZoom；暗亮主题均可见', async ({ page }) => {
    test.setTimeout(300_000)
    const { chart, mini, miniChart } = await enterWafer(page)
    await expectChartRendered(chart, 0, 60_000)
    // canvas 渲染器一个实例会铺多层 canvas（主层/hover 层/渐进层），不是一图一 canvas
    await expect(mini.locator('canvas').first()).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => hasEchartsInstance(chart)).toBe(true)
    await expect.poll(() => hasEchartsInstance(miniChart)).toBe(true)

    // 亮主题基线（仓库既有主题切换方式是 localStorage + 重载，这里先钉住起点）
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    const lightBg = await mini.evaluate((el) => getComputedStyle(el).backgroundColor)

    // 满窗：视窗框铺满内区，主图 dataZoom = 0–100
    await expect.poll(() => readZoom(chart)).toMatchObject({
      xStart: 0, xEnd: 100, yStart: 0, yEnd: 100,
    })
    await expect.poll(async () => (await readMiniRect(miniChart)).width).toBeGreaterThan(0)
    const full = await readMiniRect(miniChart)
    expect(full.width, '满窗视窗框宽度应覆盖内区').toBeGreaterThan(full.boxW * 0.85)
    expect(full.height, '满窗视窗框高度应覆盖内区').toBeGreaterThan(full.boxH * 0.8)

    // 缩到 40–50%（窗口 10%）⇒ 框缩到内区 10% 且落在中偏左/中偏下
    await chart.evaluate((el: any) => {
      const inst = el.__echartsInstance__
      inst.dispatchAction({ type: 'dataZoom', dataZoomId: 'wafer-zoom-x', start: 40, end: 50 })
      inst.dispatchAction({ type: 'dataZoom', dataZoomId: 'wafer-zoom-y', start: 40, end: 50 })
    })
    await expect.poll(() => readZoom(chart)).toMatchObject({
      xStart: 40, xEnd: 50, yStart: 40, yEnd: 50,
    })
    await expect.poll(async () => (await readMiniRect(miniChart)).width)
      .toBeLessThan(full.width * 0.4)
    const zoomed = await readMiniRect(miniChart)
    const zoomedRatio = ratiosIn(zoomed, full)
    // x: start 40% ⇒ 左边缘 40%；y: 屏幕 top = (100 - yEnd)% = 50%
    expect(zoomedRatio.left).toBeGreaterThan(0.34)
    expect(zoomedRatio.left).toBeLessThan(0.46)
    expect(zoomedRatio.top).toBeGreaterThan(0.44)
    expect(zoomedRatio.top).toBeLessThan(0.56)
    expect(zoomedRatio.width, '框宽应约等于窗口跨度 10%').toBeGreaterThan(0.06)
    expect(zoomedRatio.width).toBeLessThan(0.14)
    expect(zoomedRatio.height, '框高应约等于窗口跨度 10%').toBeGreaterThan(0.06)
    expect(zoomedRatio.height).toBeLessThan(0.14)

    // 框内下拖 20px：视窗框随指针下移 ⇒ 主图 yStart/yEnd 减小（y 轴未 inverse）
    // 缩略图钉在图表卡右下角，550px 图高下它在 720 视口外——鼠标事件只落在视口内，
    // 必须先滚进视口再取盒子（否则 pointerdown 打空、断言只剩「没动」）
    await mini.scrollIntoViewIfNeeded()
    const miniBox = await miniChart.boundingBox()
    expect(miniBox, '缩略图容器应有盒子（定位/拖拽坐标依赖它）').not.toBeNull()
    const dragFromX = miniBox!.x + zoomed.x + zoomed.width / 2
    const dragFromY = miniBox!.y + zoomed.y + zoomed.height / 2
    const beforeDrag = await readZoom(chart)
    await page.mouse.move(dragFromX, dragFromY)
    await page.mouse.down()
    await page.mouse.move(dragFromX, dragFromY + 20, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => (await readZoom(chart)).yStart)
      .toBeLessThan(beforeDrag.yStart - 3)
    const afterDrag = await readZoom(chart)
    const dyPct = beforeDrag.yStart - afterDrag.yStart
    // 20px / 内区约 150px ⇒ ~13%；上下界一起钉住「幅度正比于像素位移」
    expect(dyPct, '下拖幅度应正比于 20px / 内区高度').toBeGreaterThan(7)
    expect(dyPct).toBeLessThan(30)
    expect(afterDrag.yEnd, '窗口整体下移（end 同步减小，不是被压扁）')
      .toBeLessThan(beforeDrag.yEnd - 3)
    expect(afterDrag.yEnd - afterDrag.yStart, '拖动保持跨度').toBeCloseTo(10, 1)
    expect(Math.abs(afterDrag.xStart - beforeDrag.xStart), '竖直拖动不应横向平移')
      .toBeLessThan(0.5)

    // 框外左上角单击：以点击点为中心重设窗口（跨度不变）。
    // 屏幕左上 = 轴高位 ⇒ xPct≈15、yPct≈85；500ms 内主图应完成双轴 dispatch。
    const clickX = miniBox!.x + full.x + full.width * 0.15
    const clickY = miniBox!.y + full.y + full.height * 0.15
    const beforeClick = await readZoom(chart)
    await page.mouse.click(clickX, clickY)
    await expect.poll(async () => (await readZoom(chart)).yStart)
      .toBeGreaterThan(beforeClick.yStart + 20)
    const afterClick = await readZoom(chart)
    expect(afterClick.xStart, '点击点横向 15% ⇒ 起点约 10%').toBeGreaterThan(4)
    expect(afterClick.xStart).toBeLessThan(18)
    expect(afterClick.yStart, '点击点纵向在轴高位 ⇒ 窗口落到上沿').toBeGreaterThan(74)
    expect(afterClick.yStart).toBeLessThan(86)
    expect(afterClick.xEnd - afterClick.xStart).toBeCloseTo(10, 1)
    expect(afterClick.yEnd - afterClick.yStart).toBeCloseTo(10, 1)
    // 缩略图自己的框也必须跟着落到左上（不只是主图 dataZoom 变了）
    await expect.poll(async () => ratiosIn(await readMiniRect(miniChart), full).top)
      .toBeLessThan(0.25)

    // 亮 → 暗：addInitScript + reload 是仓库既有主题切换方式（night-visibility 同形）
    await page.addInitScript((t) => localStorage.setItem('theme', t), 'night')
    await page.reload()
    await expect(page.locator('.main-layout')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'night')
    const night = await enterWafer(page, false)
    await expectChartRendered(night.chart, 0, 60_000)
    await expect(night.mini).toBeVisible({ timeout: 15_000 })
    await expect(night.mini.locator('canvas').first()).toBeVisible({ timeout: 15_000 })
    const nightBg = await night.mini.evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(nightBg, '缩略图底色必须走 token，两主题不得同色').not.toBe(lightBg)
    // 缩略图压在图表卡右下角：面板仍在（不是被 600px 容器查询隐藏）
    await expect(night.panel.getByTestId('wafer-overview-mini')).toBeVisible()
  })
})
