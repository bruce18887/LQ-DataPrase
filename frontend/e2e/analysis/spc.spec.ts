import { test, expect, type Download, type Page, type Response } from '@playwright/test'
import { readFile, stat } from 'node:fs/promises'
import { gotoApp } from '../helpers/nav'
import { expectChartRendered, isolateChartSettings, waitLoadingGone } from '../helpers/charts'
import {
  filePicker,
  listParams,
  pickTabFile,
  selectAnalysisFile,
  selectParam,
  setActiveAnalysisTab,
} from '../helpers/params'
import { RECOMMENDED, SEEDED_FILES } from '../fixtures/test-data'
import type { SpcCapabilityResponse, SpcImrResponse } from '../../src/types'

const SPC_TAB = pageSelector('spc-tab')
const CAPABILITY_CHART = pageSelector('spc-capability-chart')
const IMR_CHART = pageSelector('spc-imr-chart')
const SINGLE_PANE = '.single-param-tab'

function pageSelector(testId: string): string {
  return `[data-testid="${testId}"]`
}

function spcResponse(page: Page, endpoint: 'capability' | 'imr', fileId: number): Promise<Response> {
  return page.waitForResponse(
    (response) => response.url().includes(`/analysis/spc/${endpoint}/`) &&
      response.request().method() === 'POST' &&
      response.request().postDataJSON()?.file_id === fileId,
    { timeout: 30_000 },
  )
}

async function readSpcPair(page: Page, fileId: number) {
  const [capabilityResponse, imrResponse] = await Promise.all([
    spcResponse(page, 'capability', fileId),
    spcResponse(page, 'imr', fileId),
  ])
  expect(capabilityResponse.status(), '能力趋势端点应返回 200').toBe(200)
  expect(imrResponse.status(), 'I-MR 端点应返回 200').toBe(200)
  return {
    capabilityResponse,
    imrResponse,
    capability: await capabilityResponse.json() as SpcCapabilityResponse,
    imr: await imrResponse.json() as SpcImrResponse,
  }
}

async function gotoSpc(page: Page): Promise<void> {
  // 首个 histogram 快路径必须记进 SPC scope：先声明，再导航。
  setActiveAnalysisTab(page, 'spc')
  await gotoApp(page, '/spc')
  await expect(page.locator(SPC_TAB)).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('spc-dev-notice')).toContainText('SPC 分析开发中')
  await expect(page.getByTestId('spc-toolbar')).toBeVisible()
  await expect(page.getByTestId('spc-beta-badge')).toHaveText('Beta')
}

async function clickSidebar(page: Page, label: '数据分析' | 'SPC 分析'): Promise<void> {
  await page.locator('aside.sidebar').getByRole('link', { name: label, exact: true }).click()
}

async function findFileId(page: Page, filename: string): Promise<number> {
  const token = await page.evaluate(() => localStorage.getItem('access_token'))
  expect(token, '已登录页面应持有 access_token').not.toBeNull()
  const response = await page.request.get('/api/v1/files/options/?include_error=1', {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(response.status(), '文件选项端点应返回 200').toBe(200)
  const payload = await response.json() as unknown
  const files = (Array.isArray(payload) ? payload : (payload as { results?: unknown[] }).results ?? []) as Array<{
    id: number
    filename: string
  }>
  const file = files.find((candidate) => candidate.filename === filename)
  expect(file, `文件选项应包含 ${filename}`).toBeTruthy()
  return file!.id
}

async function loadSpcFile(page: Page, filename = RECOMMENDED.analysis) {
  const fileId = await findFileId(page, filename)
  // 两个等待都在选文件之前注册，并按目标 file_id 过滤，
  // 避免把 SPC 页面挂载时 fallback 文件的首次响应当成目标文件响应。
  const pending = readSpcPair(page, fileId)
  await pickTabFile(page, 'spc', filename)
  await expect(filePicker(page, 'spc')).toContainText(filename.slice(0, 12), { timeout: 20_000 })
  const params = await listParams(page, 'spc')
  expect(params.length, 'SPC 参数全集应非空').toBeGreaterThan(0)
  return { fileId, params, ...await pending }
}

async function currentParam(page: Page): Promise<string> {
  return (await page.locator('.el-tab-pane:visible .param-selector .el-select').innerText()).trim()
}

function paramSelector(page: Page, scope: 'single' | 'spc') {
  return scope === 'spc'
    ? page.locator(`${SPC_TAB} .param-selector .el-select`)
    : page.locator('.el-tab-pane:visible .param-selector .el-select')
}

async function expectFileAndParam(
  page: Page,
  scope: 'single' | 'spc',
  filename: string,
  param: string,
): Promise<void> {
  await expect(filePicker(page, scope)).toContainText(filename.slice(0, 12))
  await expect(paramSelector(page, scope)).toContainText(param)
}

async function expectCurrentSpcCharts(page: Page): Promise<void> {
  for (const selector of [CAPABILITY_CHART, IMR_CHART]) {
    const chart = page.locator(selector)
    await expectChartRendered(chart)
    const hasData = await chart.evaluate((element: any) => {
      const series = element.__echartsInstance__?.getOption?.().series
      return Array.isArray(series) && series.some((item: any) => Array.isArray(item.data) && item.data.length > 0)
    })
    expect(hasData, `${selector} 当前实例应至少有一条非空 series`).toBe(true)
  }
}

async function expectLimitLabelsInsideChart(
  chart: ReturnType<Page['locator']>,
  labels: readonly string[],
): Promise<void> {
  const chartBox = await chart.boundingBox()
  expect(chartBox, 'I-MR 图表容器应有布局尺寸').not.toBeNull()
  for (const name of labels) {
    const matches = chart.locator('svg text').filter({ hasText: name })
    await expect(matches, `SVG 中 ${name} 应恰好渲染一个标签`).toHaveCount(1)
    const label = matches.first()
    await expect(label, `SVG 应实际渲染 ${name}`).toBeVisible()
    const box = await label.boundingBox()
    expect(box, `${name} label 应有布局尺寸`).not.toBeNull()
    expect(box!.x, `${name} label 左边界应在图表容器内`).toBeGreaterThanOrEqual(chartBox!.x)
    expect(box!.y, `${name} label 上边界应在图表容器内`).toBeGreaterThanOrEqual(chartBox!.y)
    expect(box!.x + box!.width, `${name} label 右边界应在图表容器内`).toBeLessThanOrEqual(chartBox!.x + chartBox!.width)
    expect(box!.y + box!.height, `${name} label 下边界应在图表容器内`).toBeLessThanOrEqual(chartBox!.y + chartBox!.height)
  }
}

async function expectAxisPixelsInsideGrid(
  chart: ReturnType<Page['locator']>,
  probes: ReadonlyArray<{ yAxisIndex: number; value: number }>,
): Promise<void> {
  const pixels = await chart.evaluate((element: any, axisProbes: ReadonlyArray<{ yAxisIndex: number; value: number }>) => {
    const instance = element.__echartsInstance__
    return axisProbes.map(({ yAxisIndex, value }) => {
      const grid = instance.getModel().getComponent('grid', yAxisIndex).coordinateSystem.getRect()
      const pixel = instance.convertToPixel({ yAxisIndex }, value)
      const [x, y] = Array.isArray(pixel) ? pixel : [grid.x, pixel]
      return { x, y, grid }
    })
  }, probes)
  for (const pixel of pixels) {
    expect(pixel.grid.width, 'grid 应有正宽度').toBeGreaterThan(0)
    expect(pixel.grid.height, 'grid 应有正高度').toBeGreaterThan(0)
    expect(pixel.x, '控制限像素 x 应落在对应 grid 内').toBeGreaterThanOrEqual(pixel.grid.x)
    expect(pixel.x, '控制限像素 x 应落在对应 grid 内').toBeLessThanOrEqual(pixel.grid.x + pixel.grid.width)
    expect(pixel.y, '控制限像素 y 应落在对应 grid 内').toBeGreaterThanOrEqual(pixel.grid.y)
    expect(pixel.y, '控制限像素 y 应落在对应 grid 内').toBeLessThanOrEqual(pixel.grid.y + pixel.grid.height)
  }
}

function syntheticImr(
  values: readonly number[],
  identity: { file_id: number; param: string },
): SpcImrResponse {
  const points = values.map((value, row_index) => ({
    row_index,
    serial: `S${String(row_index + 1).padStart(3, '0')}`,
    value,
    beyond_i_limit: false,
  }))
  const movingRanges = values.slice(1).map((value, offset) => ({
    row_index: offset + 1,
    value: Math.abs(value - values[offset]),
    beyond_mr_limit: false,
  }))
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const mrBar = movingRanges.reduce((sum, range) => sum + range.value, 0) / movingRanges.length
  const sigmaHat = mrBar / 1.128
  return {
    ...identity,
    filename: RECOMMENDED.analysis,
    excluded_row_count: 0,
    bin1_only: false,
    points,
    moving_ranges: movingRanges,
    limits: {
      i_cl: mean,
      i_ucl: mean + 3 * sigmaHat,
      i_lcl: mean - 3 * sigmaHat,
      mr_bar: mrBar,
      mr_cl: mrBar,
      mr_ucl: 3.267 * mrBar,
      mr_lcl: 0,
      sigma_hat: sigmaHat,
    },
    violations: [],
    insufficient_data: false,
    sampling: {
      total_points: values.length,
      returned_points: values.length,
      downsampled: false,
    },
  }
}

async function expectPngDownload(
  download: Download,
  chartBox: { width: number; height: number },
): Promise<void> {
  expect(await download.failure(), 'PNG 下载不得失败').toBeNull()
  const path = await download.path()
  expect(path, 'PNG 下载路径不得为空').toBeTruthy()
  const info = await stat(path!)
  expect(info.isFile(), 'PNG 下载应指向真实文件').toBe(true)
  expect(info.size, 'PNG 文件应大于 24 字节').toBeGreaterThan(24)
  const bytes = await readFile(path!)
  expect(download.suggestedFilename()).toMatch(/\.png$/i)
  expect(bytes.subarray(0, 8).toString('hex'), 'PNG 头 8 字节魔数应完整').toBe('89504e470d0a1a0a')
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  console.info(`[SPC PNG] ${download.suggestedFilename()} ${width}×${height}; chart ${chartBox.width}×${chartBox.height}`)
  expect(Math.abs(width - Math.ceil(chartBox.width * 2)), 'PNG IHDR 宽应为 chart bbox 的 2×').toBeLessThanOrEqual(1)
  expect(Math.abs(height - Math.ceil(chartBox.height * 2)), 'PNG IHDR 高应为 chart bbox 的 2×').toBeLessThanOrEqual(1)
}

async function exportChartPng(page: Page, selector = CAPABILITY_CHART): Promise<void> {
  // Canvas toolbox 没有 DOM 图标；从 ECharts view 按真实 title 找保存图片图标中心。
  const chart = page.locator(selector)
  // I-MR 是第二张图，720px 视口下图标可能落在可视区外；先滚到吸顶工具栏下方，
  // 否则 page.mouse.click 点的是视口外坐标，下载事件永远等不到。
  await chart.evaluate((element) => {
    const area = element.closest('.content-area') as HTMLElement | null
    if (!area) return
    area.scrollTop += element.getBoundingClientRect().top - 200
  })
  await page.waitForTimeout(200)
  const saveIcon = await chart.evaluate((element: any) => {
    const instance = element.__echartsInstance__
    const toolbox = Array.isArray(instance?.getOption?.().toolbox)
      ? instance.getOption().toolbox[0]
      : instance?.getOption?.().toolbox
    if (!toolbox?.feature?.saveAsImage) return null
    const toolboxModel = instance.getModel().getComponent('toolbox')
    const view = instance.getViewOfComponentModel(toolboxModel)
    const children = view?.group?.children?.() ?? []
    const icon = children.find((child: any) => child.__title === '保存图片')
    if (!icon) return null
    const rect = icon.getBoundingRect()
    icon.getComputedTransform()
    const [x, y] = icon.transformCoordToGlobal(rect.x + rect.width / 2, rect.y + rect.height / 2)
    return { x, y }
  })
  expect(saveIcon, '能力图实例应配置并可定位真实保存图片图标').not.toBeNull()
  await chart.evaluate((element: any) => {
    const instance = element.__echartsInstance__
    const calls: Array<{ method: string; options: Record<string, unknown> }> = []
    for (const method of ['renderToCanvas', 'getDataURL']) {
      const original = instance[method].bind(instance)
      instance[method] = (options: Record<string, unknown>) => {
        calls.push({ method, options })
        return original(options)
      }
    }
    element.__spcPngRenderCalls = calls
  })
  const chartBox = await chart.boundingBox()
  expect(chartBox).not.toBeNull()
  const downloadPromise = page.waitForEvent('download')
  await page.mouse.click(chartBox!.x + saveIcon!.x, chartBox!.y + saveIcon!.y)
  const download = await downloadPromise
  await expectPngDownload(download, chartBox!)
  const renderCalls = await chart.evaluate((element: any) => element.__spcPngRenderCalls)
  expect(renderCalls[0], '导出应先通过支持排除组件的 ECharts 入口').toMatchObject({
    method: 'getDataURL',
    // 图表 option 背景是 transparent，导出必须补 DOM 祖先的不透明底色
    options: { excludeComponents: ['toolbox'], backgroundColor: expect.stringMatching(/^rgb\(\d+, \d+, \d+\)$/) },
  })
}

test.describe('@p1 SPC 独立页面', { tag: ['@p1', '@analysis'] }, () => {
  test('真实后端主流程：能力趋势、I-MR、分桶重算与 PNG 导出', async ({ page }) => {
    test.slow()
    // 默认 SVG painter 也必须通过自定义导出通路得到 2× PNG，不能靠切换 Canvas 绕过。
    await isolateChartSettings(page, 'svg')
    await gotoSpc(page)
    const { capability, imr } = await loadSpcFile(page)

    expect(capability.points.length, '能力趋势应有多个分桶').toBeGreaterThan(1)
    expect(capability.meta.bucket_size).toBe(100)
    expect(capability.points.at(-1)?.is_tail, '整桶时不是尾组，不完整桶才是尾组')
      .toBe(capability.summary.total_rows % capability.meta.bucket_size !== 0)
    expect(imr.limits, 'I-MR 应计算出控制限').not.toBeNull()
    expect(imr.sampling).toEqual(expect.objectContaining({
      total_points: expect.any(Number),
      returned_points: expect.any(Number),
      downsampled: expect.any(Boolean),
    }))

    await expectChartRendered(page.locator(CAPABILITY_CHART))
    await expectChartRendered(page.locator(IMR_CHART))
    await expect(page.locator(CAPABILITY_CHART).locator('svg')).toBeVisible()
    expect(await page.locator(CAPABILITY_CHART).evaluate((element: any) =>
      element.__echartsInstance__.getZr().painter.getType())).toBe('svg')
    await expect(page.getByTestId('spc-capability-frame'))
      .toContainText('现行总体 σ 口径（ddof=0）')
    await expect(page.getByTestId('spc-summary')).toContainText('Cpk 最低')
    await expect(page.getByTestId('spc-summary')).toContainText('规格限')

    const capabilityNext = page.waitForResponse((response) => {
      if (!response.url().includes('/analysis/spc/capability/') || response.request().method() !== 'POST') return false
      return response.request().postDataJSON()?.bucket_size === 300
    }, { timeout: 30_000 })
    const bucketInput = page.getByTestId('spc-bucket-size').locator('input')
    await bucketInput.fill('300')
    await bucketInput.blur()
    const capabilityResponse = await capabilityNext
    expect(capabilityResponse.request().postDataJSON()?.bucket_size).toBe(300)
    const recalculated = await capabilityResponse.json() as SpcCapabilityResponse
    expect(recalculated.meta.bucket_size).toBe(300)
    expect(recalculated.points.at(-1)?.is_tail, '分桶后尾组仍按总行数取余判断')
      .toBe(recalculated.summary.total_rows % recalculated.meta.bucket_size !== 0)
    await expectChartRendered(page.locator(CAPABILITY_CHART))

    await exportChartPng(page)
  })

  test('Canvas 渲染器的 I-MR 导出 2× PNG', async ({ page }) => {
    test.slow()
    await isolateChartSettings(page, 'canvas')
    await gotoSpc(page)
    await loadSpcFile(page)
    const chart = page.locator(IMR_CHART)
    await expectChartRendered(chart)
    await expect(chart.locator('canvas')).toBeVisible()
    expect(await chart.evaluate((element: any) =>
      element.__echartsInstance__.getZr().painter.getType())).toBe('canvas')
    await exportChartPng(page, IMR_CHART)
  })

  test('no_valid_spec 422 显示规格空态并禁用 Min/Max 排除', async ({ page }) => {
    await page.route('**/analysis/spc/capability/', async (route) => {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'no_valid_spec', message: '当前参数缺少有效双边规格限' }),
      })
    })
    await isolateChartSettings(page, 'svg')
    await gotoSpc(page)
    const spc = page.locator(SPC_TAB)
    await expect(spc.getByText('当前参数缺少有效双边规格限', { exact: true })).toBeVisible()
    await spc.getByTestId('exclusion-rules-trigger').click()
    const panel = page.locator('[data-exclusion-panel]:visible')
    await expect(panel.getByText('该测试项没有有效 Min/Max', { exact: true })).toBeVisible()
    await expect(panel.getByText('限值加载中…', { exact: true })).toHaveCount(0)
    await expect(panel.getByTestId('exclusion-fail-below')).toBeDisabled()
    await expect(panel.getByTestId('exclusion-fail-above')).toBeDisabled()
    await expect(panel.getByTestId('exclusion-fail-any')).toBeDisabled()
  })

  test('跨页面文件与参数双向隔离，SPC 图表请求使用自己的 file_id/param', async ({ page }) => {
    test.slow()
    await isolateChartSettings(page, 'svg')
    await gotoSpc(page)
    const {
      fileId,
      params: spcParams,
      capabilityResponse: initialCapabilityResponse,
      imrResponse: initialImrResponse,
    } = await loadSpcFile(page)
    const initialCapabilityBody = initialCapabilityResponse.request().postDataJSON() as { file_id: number; param: string }
    const beforeSpcParam = initialCapabilityBody.param
    expect(initialCapabilityBody.file_id).toBe(fileId)
    await expectFileAndParam(page, 'spc', RECOMMENDED.analysis, beforeSpcParam)
    const spcParam = spcParams.length === 1
      ? spcParams[0]
      : spcParams.find((name) => name !== beforeSpcParam) ?? beforeSpcParam
    let capabilityResponse = initialCapabilityResponse
    let imrResponse = initialImrResponse
    if (spcParams.length > 1 && spcParam !== beforeSpcParam) {
      const capabilityWithParam = spcResponse(page, 'capability', fileId)
      const imrWithParam = spcResponse(page, 'imr', fileId)
      await selectParam(page, spcParam, 'spc')
      const [nextCapabilityResponse, nextImrResponse] = await Promise.all([capabilityWithParam, imrWithParam])
      capabilityResponse = nextCapabilityResponse
      imrResponse = nextImrResponse
    }
    expect(capabilityResponse.status()).toBe(200)
    expect(imrResponse.status()).toBe(200)
    expect(capabilityResponse.request().postDataJSON())
      .toEqual(expect.objectContaining({ file_id: fileId, param: spcParam }))
    expect(imrResponse.request().postDataJSON())
      .toEqual(expect.objectContaining({ file_id: fileId, param: spcParam }))
    await expectChartRendered(page.locator(CAPABILITY_CHART))
    await expectChartRendered(page.locator(IMR_CHART))
    await expectFileAndParam(page, 'spc', RECOMMENDED.analysis, spcParam)

    setActiveAnalysisTab(page, 'single')
    await clickSidebar(page, '数据分析')
    await expect(page).toHaveURL(/\/analysis$/)
    await selectAnalysisFile(page, SEEDED_FILES.ETS88_FT)
    await waitLoadingGone(page.locator(SINGLE_PANE))
    const singleParams = await listParams(page, 'single')
    expect(singleParams.length).toBeGreaterThan(0)
    const beforeSingleParam = await currentParam(page)
    const singleParam = singleParams.find((name) => name !== beforeSingleParam) ?? beforeSingleParam
    if (singleParam !== beforeSingleParam) {
      const compute = page.waitForResponse((response) =>
        response.url().includes('/analysis/histogram/') &&
        response.request().method() === 'POST' &&
        (response.request().postDataJSON()?.params ?? []).includes(singleParam),
      )
      await selectParam(page, singleParam)
      await compute
    }
    await waitLoadingGone(page.locator(SINGLE_PANE))
    await expectFileAndParam(page, 'single', SEEDED_FILES.ETS88_FT, singleParam)

    setActiveAnalysisTab(page, 'spc')
    await clickSidebar(page, 'SPC 分析')
    await expect(page).toHaveURL(/\/spc$/)
    await expectFileAndParam(page, 'spc', RECOMMENDED.analysis, spcParam)
    await expectCurrentSpcCharts(page)

    setActiveAnalysisTab(page, 'single')
    await clickSidebar(page, '数据分析')
    await expect(page).toHaveURL(/\/analysis$/)
    await expectFileAndParam(page, 'single', SEEDED_FILES.ETS88_FT, singleParam)
  })

  test('稳定过程：合成 I-MR 响应的控制线标签与轴像素真实落在 chart/grid 内', async ({ page }) => {
    test.slow()
    const values = [
      10, 10.2, 9.8, 10.1, 9.9, 10.05, 9.95, 10.15, 9.85, 10,
      10.2, 9.8, 10.1, 9.9, 10.05, 9.95, 10.15, 9.85, 10, 10,
    ]
    await page.route('**/analysis/spc/imr/', async (route) => {
      const body = route.request().postDataJSON() as { file_id: number; param: string }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(syntheticImr(values, body)),
      })
    })
    await isolateChartSettings(page, 'svg')
    await gotoSpc(page)
    const { imr } = await loadSpcFile(page)
    expect(imr.points).toHaveLength(20)
    expect(imr.violations).toEqual([])
    expect(imr.limits).not.toBeNull()
    const limits = imr.limits!
    expect(limits.i_ucl, 'I UCL 应超出数据最大值').toBeGreaterThan(Math.max(...values))
    expect(limits.i_lcl, 'I LCL 应超出数据最小值').toBeLessThan(Math.min(...values))

    const chart = page.locator(IMR_CHART)
    await expectChartRendered(chart)
    await expect(chart.locator('svg')).toBeVisible()
    await expectLimitLabelsInsideChart(chart, ['I UCL', 'I LCL', 'MR UCL'])
    await expectAxisPixelsInsideGrid(chart, [
      { yAxisIndex: 0, value: limits.i_ucl },
      { yAxisIndex: 0, value: limits.i_lcl },
      { yAxisIndex: 1, value: limits.mr_ucl },
      { yAxisIndex: 1, value: limits.mr_lcl },
    ])
  })

  test('图表帧最大化 / 还原：控制真正切换覆盖态与可访问名', async ({ page }) => {
    // 这颗是本批改成 SVG 双箭头的那颗（原来 `⤢ ⤡`），此前全站 0 条 e2e 覆盖 ——
    // 只改载体不改行为，所以判据落在「点了会怎样」：类名（CSS 的 position:fixed 覆盖层）
    // 与可访问名成对翻转。锚点用 testid：`aria-label` 是文案（会随状态变），不是稳定 id。
    await isolateChartSettings(page, 'svg')
    await gotoSpc(page)
    await loadSpcFile(page)
    const frame = page.getByTestId('spc-capability-frame')
    const toggle = frame.getByTestId('spc-chart-frame-max')
    await expect(toggle).toHaveAttribute('aria-label', '最大化图表')
    await expect(frame).not.toHaveClass(/is-maximized/)

    await toggle.click()
    await expect(frame).toHaveClass(/is-maximized/)
    await expect(frame).toHaveCSS('position', 'fixed')
    await expect(toggle).toHaveAttribute('aria-label', '还原图表')

    await toggle.click()
    await expect(frame).not.toHaveClass(/is-maximized/)
    await expect(toggle).toHaveAttribute('aria-label', '最大化图表')
  })

  test('恒定列：真实渲染 I/MR 控制线、无超限点且两轴保持非零轴域', async ({ page }) => {
    test.slow()
    await page.route('**/analysis/spc/imr/', async (route) => {
      const body = route.request().postDataJSON() as { file_id: number; param: string }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(syntheticImr(Array.from({ length: 20 }, () => 7), body)),
      })
    })
    await isolateChartSettings(page, 'svg')
    await gotoSpc(page)
    const { imr } = await loadSpcFile(page)
    expect(imr.points).toHaveLength(20)
    expect(imr.moving_ranges.every((range) => range.value === 0)).toBe(true)
    expect(imr.limits).toEqual(expect.objectContaining({
      i_cl: 7, i_ucl: 7, i_lcl: 7, mr_cl: 0, mr_ucl: 0, mr_lcl: 0,
    }))
    expect(imr.violations).toEqual([])

    const chart = page.locator(IMR_CHART)
    await expectChartRendered(chart)
    await expect(chart.locator('svg')).toBeVisible()
    await expectLimitLabelsInsideChart(chart, ['I UCL / CL / LCL', 'MR UCL / CL / LCL'])
    const rendered = await chart.evaluate((element: any) => {
      const instance = element.__echartsInstance__
      const model = instance.getModel()
      return {
        iViolations: model.getSeriesByIndex(2).getData().count(),
        mrViolations: model.getSeriesByIndex(3).getData().count(),
        extents: [0, 1].map((index) =>
          model.getComponent('yAxis', index).axis.scale.getExtent(),
        ),
      }
    })
    expect(rendered.iViolations, 'I 超限散点不得有真实数据点').toBe(0)
    expect(rendered.mrViolations, 'MR 超限散点不得有真实数据点').toBe(0)
    for (const [min, max] of rendered.extents) {
      expect(min, '恒定列轴域不能坍成单值').toBeLessThan(max)
    }
  })
})
