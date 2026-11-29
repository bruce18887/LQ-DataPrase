import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import type { SpcCapabilityResponse, SpcImrResponse } from '../../src/types'
import { formatImrTooltip } from '../../src/pages/analysis/components/spc/spcPresentation'

const ANALYSIS = new URL('../../src/pages/analysis/', import.meta.url)
let moduleSeq = 0
function source(relative: string): string {
  const url = new URL(relative, ANALYSIS)
  expect(existsSync(url), `${relative} 尚未创建`).toBe(true)
  return readFileSync(url, 'utf8')
}

/** node 档不编译 Vue；只从普通 script 块取纯函数，type-only import 由 TS 转译移除。 */
async function scriptExports(relative: string): Promise<Record<string, (...args: any[]) => any>> {
  const block = source(relative).match(/<script lang="ts">([\s\S]*?)<\/script>/)
  expect(block, `${relative} 缺少可测试的普通 script 导出块`).not.toBeNull()
  const js = transpileModule(block![1], {
    compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2023 },
  }).outputText
  const encoded = Buffer.from(js).toString('base64')
  return import(`data:text/javascript;base64,${encoded}#${moduleSeq++}`) as Promise<Record<string, (...args: any[]) => any>>
}

function capabilityFixture(): SpcCapabilityResponse {
  return {
    file_id: 1,
    filename: 'x.csv',
    excluded_row_count: 0,
    meta: {
      param: 'P', lsl: 9, usl: 11, bucket_size: 20,
      cpk_a: 1.67, cpk_b: 1.33, cpk_c: 1, spec_valid: true,
      bin1_only: false, formula_note: '现行总体 σ 口径（ddof=0）',
    },
    points: [
      {
        bucket_index: 0, row_start: 0, row_end: 19,
        serial_start: 0, serial_end: null,
        total_n: 20, valid_n: 1, mean: null, std: null,
        cp: null, cpk: null, cp_level: 'N/A', cpk_level: 'N/A',
        is_tail: false, below_threshold: false,
      },
      {
        bucket_index: 1, row_start: 20, row_end: 25,
        serial_start: 'S021', serial_end: 'S026',
        total_n: 6, valid_n: 6, mean: 9, std: 0.5,
        cp: 2 / 3, cpk: 0, cp_level: 'D级 (不足)', cpk_level: 'D级 (不足)',
        is_tail: true, below_threshold: true,
      },
    ],
    summary: { total_rows: 26, valid_values: 7, bucket_count: 2 },
  }
}

type RawImrValue = number | null

function finiteImrValue(value: RawImrValue): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function imrViolationReason(value: number, lower: number, upper: number): string | null {
  if (value > upper) return 'above_ucl'
  if (value < lower) return 'below_lcl'
  return null
}

/** 按 compute_imr 的公式从原始行重建响应；null 行同时打断两侧移动极差。 */
function imrFixture(rawValues: readonly RawImrValue[] = [
  0, 0, 10, 0, 0, 0, 0, 0, 0, 0, null, 0, 0, 0, 0, 0, 0, -8, 0, 0, 0,
]): SpcImrResponse {
  const points = rawValues.flatMap((value, rowIndex) => finiteImrValue(value) ? [{
    row_index: rowIndex,
    serial: `S${String(rowIndex + 1).padStart(3, '0')}`,
    value,
    beyond_i_limit: false,
  }] : [])
  const movingRanges = rawValues.slice(1).flatMap((value, offset) => {
    const previous = rawValues[offset]
    return finiteImrValue(previous) && finiteImrValue(value) ? [{
      row_index: offset + 1,
      value: Math.abs(value - previous),
      beyond_mr_limit: false,
    }] : []
  })
  const insufficientData = points.length < 20 || movingRanges.length === 0
  const violations: SpcImrResponse['violations'] = []
  let limits: SpcImrResponse['limits'] = null

  if (!insufficientData) {
    const mean = points.reduce((sum, point) => sum + point.value, 0) / points.length
    const mrBar = movingRanges.reduce((sum, point) => sum + point.value, 0) / movingRanges.length
    const sigmaHat = mrBar / 1.128
    limits = {
      i_cl: mean,
      i_ucl: mean + 3 * sigmaHat,
      i_lcl: mean - 3 * sigmaHat,
      mr_bar: mrBar,
      mr_cl: mrBar,
      mr_ucl: 3.267 * mrBar,
      mr_lcl: 0,
      sigma_hat: sigmaHat,
    }
    for (const point of points) {
      const reason = imrViolationReason(point.value, limits.i_lcl, limits.i_ucl)
      point.beyond_i_limit = reason !== null
      if (reason) violations.push({ kind: 'I', row_index: point.row_index, reason, value: point.value })
    }
    for (const point of movingRanges) {
      const reason = imrViolationReason(point.value, limits.mr_lcl, limits.mr_ucl)
      point.beyond_mr_limit = reason !== null
      if (reason) violations.push({ kind: 'MR', row_index: point.row_index, reason, value: point.value })
    }
  }

  return {
    file_id: 1, filename: 'x.csv', param: 'P', excluded_row_count: 0, bin1_only: false,
    points,
    moving_ranges: movingRanges,
    limits,
    violations,
    insufficient_data: insufficientData,
    sampling: {
      total_points: points.length,
      returned_points: insufficientData ? 0 : points.length,
      downsampled: false,
    },
  }
}

function stableImrFixture(): SpcImrResponse {
  return imrFixture([
    10, 10.2, 9.8, 10.1, 9.9, 10.05, 9.95, 10.15, 9.85, 10,
    10.2, 9.8, 10.1, 9.9, 10.05, 9.95, 10.15, 9.85, 10, 10,
  ])
}

function fakeImrTheme() {
  return {
    colors: { errorColor: '#d00', brandColor: '#00d', seriesColors: ['#111', '#222'] },
    base: {
      legend: { textStyle: { color: '#aaa' } },
      tooltip: { textStyle: { color: '#bbb' } },
      grid: { borderColor: '#ccc' },
      xAxis: { axisLabel: { color: '#ddd' }, nameTextStyle: { color: '#eee' } },
      yAxis: { axisLabel: { color: '#ddd' }, nameTextStyle: { color: '#eee' } },
    },
    fontFamily: 'fake-font',
    micro: 8,
    dense: 10,
    toolbox: ({ name, right, top }: { name: string; right: number; top: number }) => ({
      feature: { saveAsImage: { name } }, right, top,
    }),
    formatAxisValue: (value: number) => `axis(${value})`,
    formatImrTooltip,
  }
}
/** test_spc_imr.py 的 MR-only 场景：compute_imr(df, 'P', max_points=20) 精确响应快照。 */
function downsampledImrFixture(): SpcImrResponse {
  return {
    file_id: 1, filename: 'x.csv', param: 'P', excluded_row_count: 0, bin1_only: false,
    points: [
      { row_index: 0, serial: 'S001', value: -1, beyond_i_limit: false }, { row_index: 5, serial: 'S006', value: 1, beyond_i_limit: false },
      { row_index: 10, serial: 'S011', value: -1, beyond_i_limit: false }, { row_index: 15, serial: 'S016', value: 1, beyond_i_limit: false },
      { row_index: 20, serial: 'S021', value: -1, beyond_i_limit: false }, { row_index: 26, serial: 'S027', value: -1, beyond_i_limit: false },
      { row_index: 31, serial: 'S032', value: 1, beyond_i_limit: false }, { row_index: 36, serial: 'S037', value: -1, beyond_i_limit: false },
      { row_index: 41, serial: 'S042', value: 1, beyond_i_limit: false }, { row_index: 46, serial: 'S047', value: -1, beyond_i_limit: false },
      { row_index: 52, serial: 'S053', value: -1, beyond_i_limit: false }, { row_index: 57, serial: 'S058', value: 1, beyond_i_limit: false },
      { row_index: 62, serial: 'S063', value: -1, beyond_i_limit: false }, { row_index: 67, serial: 'S068', value: 1, beyond_i_limit: false },
      { row_index: 72, serial: 'S073', value: -1, beyond_i_limit: false }, { row_index: 78, serial: 'S079', value: -1, beyond_i_limit: false },
      { row_index: 83, serial: 'S084', value: 1, beyond_i_limit: false }, { row_index: 88, serial: 'S089', value: -1, beyond_i_limit: false },
      { row_index: 93, serial: 'S094', value: 1, beyond_i_limit: false }, { row_index: 99, serial: 'S100', value: 1, beyond_i_limit: false },
    ],
    moving_ranges: [
      { row_index: 1, value: 2, beyond_mr_limit: false }, { row_index: 6, value: 2, beyond_mr_limit: false },
      { row_index: 11, value: 2, beyond_mr_limit: false }, { row_index: 16, value: 2, beyond_mr_limit: false },
      { row_index: 21, value: 2, beyond_mr_limit: false }, { row_index: 26, value: 2, beyond_mr_limit: false },
      { row_index: 31, value: 2, beyond_mr_limit: false }, { row_index: 37, value: 2, beyond_mr_limit: false },
      { row_index: 42, value: 2, beyond_mr_limit: false }, { row_index: 47, value: 2, beyond_mr_limit: false },
      { row_index: 51, value: 7, beyond_mr_limit: true }, { row_index: 52, value: 2.5, beyond_mr_limit: false },
      { row_index: 57, value: 2, beyond_mr_limit: false }, { row_index: 62, value: 2, beyond_mr_limit: false },
      { row_index: 68, value: 2, beyond_mr_limit: false }, { row_index: 73, value: 2, beyond_mr_limit: false },
      { row_index: 78, value: 2, beyond_mr_limit: false }, { row_index: 83, value: 2, beyond_mr_limit: false },
      { row_index: 88, value: 2, beyond_mr_limit: false }, { row_index: 93, value: 2, beyond_mr_limit: false },
      { row_index: 99, value: 2, beyond_mr_limit: false },
    ],
    limits: {
      mr_bar: 2.0606060606060606, i_cl: 0, i_ucl: 5.48033526756931, i_lcl: -5.48033526756931,
      mr_cl: 2.0606060606060606, mr_ucl: 6.731999999999999, mr_lcl: 0, sigma_hat: 1.8267784225231034,
    },
    violations: [{ kind: 'MR', row_index: 51, serial: 'S052', reason: 'above_ucl', value: 7 }],
    insufficient_data: false,
    sampling: { total_points: 100, returned_points: 20, downsampled: true },
  }
}
describe('SPC 页签与文件选择器接线', () => {
  it('AnalysisPage 注册懒加载的第五个 SPC tab', () => {
    const page = source('AnalysisPage.vue')
    expect(page.match(/<el-tab-pane\b/g)).toHaveLength(5)
    expect(page).toContain("import SpcTab from './components/spc/SpcTab.vue'")
    expect(page).toMatch(/<el-tab-pane label="SPC" name="spc" lazy>\s*<SpcTab :files="files" \/>\s*<\/el-tab-pane>/)
    expect(page).toContain('5 个 tab')
  })

  it('AnalysisFilePicker 增加 spc scope，同时保留既有 data/popper 契约', () => {
    const picker = source('components/AnalysisFilePicker.vue')
    expect(picker).toMatch(/type PickerScope = [^\n]*'spc'/)
    expect(picker).toContain(':data-file-picker="scope"')
    expect(picker).toContain(':popper-class="popperClass"')
    expect(picker).toContain('五个 tab')
  })

  it('SpcTab 使用 computed files、useSpc 原样 refs 与左 5/右 19 布局', () => {
    const tab = source('components/spc/SpcTab.vue')
    expect(tab).toContain('data-testid="spc-tab"')
    expect(tab).toContain('computed(() => props.files)')
    expect(tab).toContain('useSpc(files)')
    for (const name of [
      'fileId', 'params', 'selectedParam', 'loading', 'bucketSize', 'bin1Only',
      'exclusionRules', 'capability', 'imr', 'reload', 'paramLimits', 'excludedCount',
    ]) expect(tab).toContain(name)
    expect(tab).toContain(':left-panel-span="5"')
    expect(tab).toContain(':right-panel-span="19"')
    expect(tab).toMatch(/<template #left-panel>[\s\S]*?<SpcControls[\s\S]*?<\/template>/)
    expect(tab).toMatch(/<template #right-panel>[\s\S]*?spc-capability-frame[\s\S]*?spc-imr-frame[\s\S]*?<SpcDetailTable/)
    expect(tab).toContain('请选择参数')
  })

  it('SpcControls 精确 props/emits，并绑定文件、参数、分桶、Bin1、排除规则', () => {
    const controls = source('components/spc/SpcControls.vue')
    const props = controls.match(/defineProps<\{([\s\S]*?)\}>\(\)/)?.[1] ?? ''
    const emits = controls.match(/defineEmits<\{([\s\S]*?)\}>\(\)/)?.[1] ?? ''
    expect([...props.matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1]).sort()).toEqual([
      'files', 'fileId', 'params', 'selectedParam', 'bucketSize', 'bin1Only',
      'exclusionRules', 'paramLimits', 'excludedCount', 'loading',
    ].sort())
    expect([...emits.matchAll(/'([^']+)':/g)].map((m) => m[1]).sort()).toEqual([
      'update:fileId', 'update:selectedParam', 'update:bucketSize',
      'update:bin1Only', 'update:exclusionRules',
    ].sort())
    expect(controls).toContain('scope="spc"')
    expect(controls).toContain('block')
    expect(controls).toContain(':loading="loading"')
    expect(controls).toContain('popper-class="dp-param-popper-spc"')
    expect(controls).toContain('data-testid="spc-bucket-size"')
    expect(controls).toContain(':min="20"')
    expect(controls).toContain(':max="1000"')
    expect(controls).toContain(':step="10"')
    expect(controls).toContain('Number($event ?? 100)')
    expect(controls).toContain('仅用 Pass 数据 (Bin1)')
    expect(controls).toContain(':current-param="selectedParam"')
    expect(controls).toContain(':param-limits="paramLimits"')
    expect(controls).toContain(':excluded-count="excludedCount"')
    expect(controls).not.toMatch(/DataFilterSection|IQR|iqr/)
  })

  it('所有承重 testid 与图标式最大化按钮就位', () => {
    const tab = source('components/spc/SpcTab.vue')
    const frame = source('components/spc/SpcChartFrame.vue')
    const capability = source('components/spc/CapabilityTrendChart.vue')
    const imr = source('components/spc/ImrChart.vue')
    const detail = source('components/spc/SpcDetailTable.vue')
    for (const id of ['spc-capability-frame', 'spc-imr-frame']) expect(tab).toContain(id)
    expect(capability).toContain('data-testid="spc-capability-chart"')
    expect(imr).toContain('data-testid="spc-imr-chart"')
    expect(detail).toContain('data-testid="spc-capability-detail"')
    expect(detail).toContain('data-testid="spc-imr-detail"')
    expect(frame).toContain(':data-testid="testId"')
    expect(frame).toContain("testId: 'spc-chart-frame'")
    expect(frame).toMatch(/<button[\s\S]*?v-if="maximizable"[\s\S]*?@click="maximized = !maximized"[\s\S]*?<\/button>/)
    expect(frame).toContain(":class=\"{ 'is-maximized': maximized }\"")
    expect(frame).toContain('const maximized = ref(false)')
    expect(frame).toContain(':title="maximized ? \'还原图表\' : \'最大化图表\'"')
    expect(frame).toContain(':aria-label="maximized ? \'还原图表\' : \'最大化图表\'"')
  })
})
describe('SPC 中性空态与纯投影行为', () => {
  it('中性错误码不升级为红色请求失败，response.insufficient_data 同样成立', async () => {
    const { capabilityNeutralMessage, imrNeutralMessage } = await scriptExports('components/spc/SpcTab.vue')
    expect(capabilityNeutralMessage('no_valid_spec', null)).toBe('当前参数缺少有效双边规格限')
    expect(capabilityNeutralMessage('no_valid_values', null)).toBe('当前参数没有有效数值')
    expect(capabilityNeutralMessage('network_error', capabilityFixture())).toBeNull()
    expect(imrNeutralMessage('insufficient_data', null)).toBe('有效单值不足 20 个，无法计算控制限')
    expect(imrNeutralMessage(null, { ...imrFixture(), insufficient_data: true })).toBe('有效单值不足 20 个，无法计算控制限')
    const tab = source('components/spc/SpcTab.vue')
    expect(tab).toContain('ErrorBanner')
    expect(tab).toContain('@retry="reload"')
    expect(tab).not.toMatch(/no_valid_spec[\s\S]{0,120}ErrorBanner/)
  })

  it('能力 fixture 遵守少样本、零 Cpk 与汇总有效数契约', () => {
    const fixture = capabilityFixture()
    const [insufficient, zeroCpk] = fixture.points
    expect(insufficient).toMatchObject({
      valid_n: 1, mean: null, std: null, cp: null, cpk: null, cpk_level: 'N/A',
    })
    expect(zeroCpk.std).toBeGreaterThan(0)
    expect(zeroCpk.mean).toBe(fixture.meta.lsl)
    expect(zeroCpk.cpk).toBe(0)
    expect(fixture.summary.valid_values).toBe(fixture.points.reduce((sum, point) => sum + point.valid_n, 0))
  })

  it('能力 tooltip 的行/Serial 范围正确，null 指标为 N/A，真实 0 仍为 0', async () => {
    const { capabilityTooltipHtml } = await scriptExports('components/spc/CapabilityTrendChart.vue')
    const [first, second] = capabilityFixture().points
    const firstHtml = capabilityTooltipHtml(first)
    expect(firstHtml).toContain('行范围: 1–20')
    expect(firstHtml).toContain('Serial 范围: 0–—')
    expect(firstHtml).toContain('总数: 20')
    expect(firstHtml).toContain('有效数: 1')
    expect(firstHtml).toContain('Mean: N/A')
    expect(firstHtml).toContain('STD: N/A')
    expect(firstHtml).toContain('Cp: N/A')
    expect(firstHtml).toContain('Cpk: N/A')
    const secondHtml = capabilityTooltipHtml(second)
    expect(secondHtml).toContain('行范围: 21–26')
    expect(secondHtml).toContain('Serial 范围: S021–S026')
    expect(secondHtml).toContain('Mean: 9')
    expect(secondHtml).toContain('STD: 0.5')
    expect(secondHtml).toContain('Cp: 0.6666666666666666')
    expect(secondHtml).toContain('Cpk: 0')
  })

  it('I-MR fixture 按后端公式计算完整点、断开的 MR、控制限与 violations', () => {
    const fixture = imrFixture()
    expect(fixture.points).toHaveLength(20)
    expect(fixture.points.map((point) => point.row_index)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    ])
    expect(fixture.moving_ranges.map((point) => point.row_index)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    ])
    expect(fixture.moving_ranges.map((point) => point.value)).toEqual([
      0, 10, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 8, 0, 0,
    ])
    expect(fixture.limits).not.toBeNull()
    const limits = fixture.limits!
    expect(limits.i_cl).toBeCloseTo(0.1)
    expect(limits.mr_bar).toBeCloseTo(2)
    expect(limits.sigma_hat).toBeCloseTo(2 / 1.128)
    expect(limits.i_ucl).toBeCloseTo(limits.i_cl + 3 * limits.sigma_hat)
    expect(limits.i_lcl).toBeCloseTo(limits.i_cl - 3 * limits.sigma_hat)
    expect(limits.mr_ucl).toBeCloseTo(3.267 * limits.mr_bar)
    expect(fixture.violations).toEqual([
      { kind: 'I', row_index: 2, reason: 'above_ucl', value: 10 },
      { kind: 'I', row_index: 17, reason: 'below_lcl', value: -8 },
      { kind: 'MR', row_index: 2, reason: 'above_ucl', value: 10 },
      { kind: 'MR', row_index: 3, reason: 'above_ucl', value: 10 },
      { kind: 'MR', row_index: 17, reason: 'above_ucl', value: 8 },
      { kind: 'MR', row_index: 18, reason: 'above_ucl', value: 8 },
    ])
    expect(fixture.insufficient_data).toBe(false)
    expect(fixture.sampling).toEqual({ total_points: 20, returned_points: 20, downsampled: false })
  })

  it('I-MR 直接使用原始行号坐标，不建分类轴并保留全部异常', async () => {
    const { buildImrChartProjection } = await scriptExports('components/spc/ImrChart.vue')
    const projection = buildImrChartProjection(imrFixture())
    expect(Object.keys(projection)).toEqual(['iData', 'mrData', 'iViolationData', 'mrViolationData'])
    expect(projection.iData).toHaveLength(20)
    expect(projection.iData[2]).toEqual([3, 10])
    expect(projection.iData[16]).toEqual([18, -8])
    expect(projection.mrData).toEqual([
      [2, 0], [3, 10], [4, 10], [5, 0], [6, 0], [7, 0], [8, 0], [9, 0], [10, 0],
      [13, 0], [14, 0], [15, 0], [16, 0], [17, 0], [18, 8], [19, 8], [20, 0], [21, 0],
    ])
    expect(projection.iViolationData).toEqual([[3, 10], [18, -8]])
    expect(projection.mrViolationData).toEqual([[3, 10], [4, 10], [18, 8], [19, 8]])
    expect(buildImrChartProjection({ ...imrFixture(), violations: Array.from({ length: 1000 }, (_, i) => ({ kind: 'I', row_index: i * 1000, value: 10, reason: 'above_ucl' })) })).not.toHaveProperty('categories')
  })

  it('I-MR option 的稳定夹具保留三条控制线，恒定列按轴值合并并用品牌色', async () => {
    const { buildImrChartOption } = await scriptExports('components/spc/ImrChart.vue')
    const fixture = stableImrFixture()
    const limits = fixture.limits!
    const option = buildImrChartOption(fixture, fakeImrTheme())
    const iValues = fixture.points.map((point) => point.value)
    const mrValues = fixture.moving_ranges.map((point) => point.value)

    expect(fixture.violations).toEqual([])
    expect(option.yAxis[0].min).toBeLessThan(Math.min(...iValues, limits.i_lcl))
    expect(option.yAxis[0].max).toBeGreaterThan(Math.max(...iValues, limits.i_ucl))
    expect(option.yAxis[1].min).toBeLessThan(Math.min(...mrValues, limits.mr_lcl))
    expect(option.yAxis[1].max).toBeGreaterThan(Math.max(...mrValues, limits.mr_ucl))
    expect(option.series[0].markLine.data.map((line: any) => line.name)).toEqual(['I UCL', 'I CL', 'I LCL'])
    expect(option.series[1].markLine.data.map((line: any) => line.name)).toEqual(['MR UCL', 'MR CL', 'MR LCL'])
    expect(option.series[0].markLine.silent).toBe(true)
    expect(option.series[1].markLine.silent).toBe(true)
    expect(option.series[0].markLine.label.position).toBe('insideEndTop')
    expect(option.series[1].markLine.label.position).toBe('insideEndTop')
    expect(option.xAxis.map((axis: any) => [axis.type, axis.data, axis.name])).toEqual([['value', undefined, undefined], ['value', undefined, '原始行号']])
    expect(option.yAxis.map((axis: any) => axis.name)).toEqual(['单值', '移动极差'])
    expect(option.grid).toEqual([
      { borderColor: '#ccc', top: 48, height: '38%', left: 64, right: 28 },
      { borderColor: '#ccc', top: '58%', height: '30%', left: 64, right: 28 },
    ])
    expect(option.legend).toMatchObject({
      data: ['I', 'MR', 'I 超限', 'MR 超限'], top: 4, left: 'center',
      textStyle: { color: '#aaa', fontFamily: 'fake-font', fontSize: 10 },
    })
    expect(option.toolbox).toEqual({
      feature: { saveAsImage: { name: 'P_SPC_IMR' } }, right: 8, top: 4,
    })
    const constant = buildImrChartOption(imrFixture(Array(20).fill(10)), fakeImrTheme())
    expect(constant.series[0].markLine.data).toHaveLength(1)
    expect(constant.series[0].markLine.data[0]).toMatchObject({
      name: 'I UCL / CL / LCL', yAxis: 10,
      lineStyle: { color: '#00d' }, label: { color: '#00d' },
    })
    expect(constant.series[1].markLine.data).toHaveLength(1)
    expect(constant.series[1].markLine.data[0]).toMatchObject({
      name: 'MR UCL / CL / LCL', yAxis: 0,
      lineStyle: { color: '#00d' }, label: { color: '#00d' },
    })
  })

  it('I-MR option 的 series 轴索引与异常散点坐标正确，轴域也包含异常数据', async () => {
    const { buildImrChartOption } = await scriptExports('components/spc/ImrChart.vue')
    const fixture = imrFixture()
    const limits = fixture.limits!
    const option = buildImrChartOption(fixture, fakeImrTheme())
    expect(option.series.map((series: any) => ({
      name: series.name, type: series.type, xAxisIndex: series.xAxisIndex, yAxisIndex: series.yAxisIndex,
    }))).toEqual([
      { name: 'I', type: 'line', xAxisIndex: 0, yAxisIndex: 0 },
      { name: 'MR', type: 'line', xAxisIndex: 1, yAxisIndex: 1 },
      { name: 'I 超限', type: 'scatter', xAxisIndex: 0, yAxisIndex: 0 },
      { name: 'MR 超限', type: 'scatter', xAxisIndex: 1, yAxisIndex: 1 },
    ])
    expect(option.series[2].data).toEqual([[3, 10], [18, -8]])
    expect(option.series[3].data).toEqual([[3, 10], [4, 10], [18, 8], [19, 8]])
    const iValues = [
      ...fixture.points.map((point) => point.value),
      ...fixture.violations.filter((violation) => violation.kind === 'I').map((violation) => violation.value),
    ]
    const mrValues = [
      ...fixture.moving_ranges.map((point) => point.value),
      ...fixture.violations.filter((violation) => violation.kind === 'MR').map((violation) => violation.value),
    ]
    expect(option.yAxis[0].min).toBeLessThan(Math.min(...iValues, limits.i_lcl))
    expect(option.yAxis[0].max).toBeGreaterThan(Math.max(...iValues, limits.i_ucl))
    expect(option.yAxis[1].min).toBeLessThan(Math.min(...mrValues, limits.mr_lcl))
    expect(option.yAxis[1].max).toBeGreaterThan(Math.max(...mrValues, limits.mr_ucl))
  })

  it('防御性畸形响应 limits=null 时不画控制线，异常散点坐标仍完整保留', async () => {
    const { buildImrChartOption } = await scriptExports('components/spc/ImrChart.vue')
    // 此组合真实 API 不可达：不足 20 点时后端提前返回 422，这里仅验证前端 option 对 limits=null 的防御性容错。
    const fixture = { ...imrFixture(), limits: null, insufficient_data: true }
    const option = buildImrChartOption(fixture, fakeImrTheme())
    expect(option.series[0]).not.toHaveProperty('markLine')
    expect(option.series[1]).not.toHaveProperty('markLine')
    expect(option.series[2].data).toEqual([[3, 10], [18, -8]])
    expect(option.series[3].data).toEqual([[3, 10], [4, 10], [18, 8], [19, 8]])
  })

  it('轴域无有限值时返回 null', async () => {
    const { calculateImrAxisBounds } = await scriptExports('components/spc/ImrChart.vue')
    expect(calculateImrAxisBounds([Number.NaN, Infinity, -Infinity], [])).toBeNull()
  })

  it('轴域同值时保留非零余量且负控制限不钳到 0', async () => {
    const { calculateImrAxisBounds } = await scriptExports('components/spc/ImrChart.vue')
    const equal = calculateImrAxisBounds([4, Number.NaN], [4])!
    expect(equal.min).toBeLessThan(4)
    expect(equal.max).toBeGreaterThan(4)
    const negative = calculateImrAxisBounds([-4, -2], [-5, -1])!
    expect(negative.min).toBeLessThan(-5)
    expect(negative.max).toBeLessThan(0)
  })

  it('越限机器码与既有中文方向都映射为中文展示', async () => {
    const { formatViolationReason } = await import('../../src/pages/analysis/components/spc/spcPresentation')
    expect(formatViolationReason('above_ucl')).toBe('高于 UCL')
    expect(formatViolationReason('below_lcl')).toBe('低于 LCL')
    expect(formatViolationReason('高于 UCL')).toBe('高于 UCL')
    expect(formatViolationReason('低于 LCL')).toBe('低于 LCL')
  })

  it('I-MR option tooltip 委托 formatter，原始坐标显示中文方向且标量控制限不是 N/A', async () => {
    const { buildImrChartOption } = await scriptExports('components/spc/ImrChart.vue')
    const fixture = imrFixture()
    const formatter = buildImrChartOption(fixture, fakeImrTheme()).tooltip.formatter
    const above = formatter({ seriesName: 'I 超限', value: [3, 10] })
    expect(above).toContain('行号: 3')
    expect(above).toContain('数值: axis(10)')
    expect(above).toContain('越限方向: 高于 UCL')
    const below = formatter({ seriesName: 'I 超限', value: [18, -8] })
    expect(below).toContain('行号: 18')
    expect(below).toContain('越限方向: 低于 LCL')
    const mr = formatter({ seriesName: 'MR 超限', value: [3, 10] })
    expect(mr).toContain('<strong>MR</strong>')
    expect(mr).toContain('越限方向: 高于 UCL')

    const stable = stableImrFixture()
    const stableOption = buildImrChartOption(stable, fakeImrTheme())
    const scalar = stableOption.tooltip.formatter({ seriesName: 'I UCL', value: stable.limits!.i_ucl })
    expect(scalar).toContain('行号: —')
    expect(scalar).toContain(`数值: axis(${stable.limits!.i_ucl})`)
    expect(scalar).not.toContain('N/A')
    expect(stableOption.series[0].markLine.label.formatter({
      name: 'I UCL', value: stable.limits!.i_ucl,
    })).toBe(`I UCL axis(${stable.limits!.i_ucl})`)
  })

  it('共享明细投影完整 violations，并按 row_index 回查 I point Serial', async () => {
    const { capabilityDetailRows, imrDetailRows, formatDetailValue } = await import('../../src/pages/analysis/components/spc/spcPresentation')
    const capabilityRows = capabilityDetailRows(capabilityFixture())
    expect(capabilityRows[0]).toMatchObject({
      bucket_number: 1, row_range: '1–20', serial_range: '0–—', mean: '—', cpk: '—', tail: '否',
    })
    expect(capabilityRows[1]).toMatchObject({
      bucket_number: 2, row_range: '21–26', serial_range: 'S021–S026', mean: '9', cpk: '0', tail: '是',
    })
    expect(imrDetailRows(imrFixture())).toEqual([
      { kind: 'I', row_number: 3, serial: 'S003', value: '10', reason: '高于 UCL' },
      { kind: 'I', row_number: 18, serial: 'S018', value: '-8', reason: '低于 LCL' },
      { kind: 'MR', row_number: 3, serial: 'S003', value: '10', reason: '高于 UCL' },
      { kind: 'MR', row_number: 4, serial: 'S004', value: '10', reason: '高于 UCL' },
      { kind: 'MR', row_number: 18, serial: 'S018', value: '8', reason: '高于 UCL' },
      { kind: 'MR', row_number: 19, serial: 'S019', value: '8', reason: '高于 UCL' },
    ])
    expect(imrDetailRows(stableImrFixture())).toEqual([])
    expect(formatDetailValue(null)).toBe('—')
    expect(formatDetailValue(undefined)).toBe('—')
    expect(formatDetailValue(Number.NaN)).toBe('—')
    expect(formatDetailValue(0)).toBe('0')
  })

  it('降采样 MR 明细使用当前行 Serial，point51 不在返回 points', async () => {
    const { imrDetailRows } = await import('../../src/pages/analysis/components/spc/spcPresentation')
    const fixture = downsampledImrFixture()
    expect(fixture.points.map((point) => point.row_index)).not.toContain(51)
    expect(imrDetailRows(fixture)).toEqual([
      { kind: 'MR', row_number: 52, serial: 'S052', value: '7', reason: '高于 UCL' },
    ])
  })

  it('旧 I-MR 响应缺少 violation.serial 时回退到对应 point Serial', async () => {
    const { imrDetailRows } = await import('../../src/pages/analysis/components/spc/spcPresentation')
    const fixture = imrFixture()
    const legacyViolation = fixture.violations.find((violation) => violation.kind === 'I' && violation.row_index === 17)!
    delete legacyViolation.serial
    expect(imrDetailRows(fixture)).toContainEqual({
      kind: 'I', row_number: 18, serial: 'S018', value: '-8', reason: '低于 LCL',
    })
  })
})
describe('SPC 图表与明细静态契约', () => {
  it('能力图消费正确 spcModel 路径，保留 base 嵌套样式、阈值/尾组/低 Cpk 与 toolbox', () => {
    const chart = source('components/spc/CapabilityTrendChart.vue')
    expect(chart).toContain("from '../../spc/spcModel'")
    expect(chart).toContain('capabilityChartModel(response)')
    expect(chart).toContain('现行总体 σ 口径（ddof=0）')
    for (const token of ['useChart', 'useEChartsTheme', 'getBaseOption', 'buildSpcChartToolbox', 'formatAxisValue', 'chartFontSize', 'fontFamily']) {
      expect(chart).toContain(token)
    }
    expect(chart).toContain('animation: false')
    expect(chart.match(/connectNulls: false/g)).toHaveLength(2)
    expect(chart).toContain("data: ['Cp', 'Cpk', 'B 阈值', '尾组']")
    expect(chart).toContain("type: 'dashed'")
    expect(chart).toContain("symbol: 'diamond'")
    expect(chart).toContain('warnColor')
    expect(chart).toContain('errorColor')
    expect(chart).toContain('...base.legend')
    expect(chart).toContain('...base.tooltip')
    expect(chart).toContain('...base.xAxis')
    expect(chart).toContain('...base.yAxis')
    for (const spcChart of [chart, source('components/spc/ImrChart.vue')]) expect(spcChart).toContain('buildSpcChartToolbox')
    expect(chart).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('明细列顺序严格，两个 dense small 表均有 max-height，数据源不是降采样 points', () => {
    const detail = source('components/spc/SpcDetailTable.vue')
    const labels = [...detail.matchAll(/label="([^"]+)"/g)].map((m) => m[1])
    expect(labels).toEqual([
      '桶号', '行范围', 'Serial 范围', '总数', '有效数', 'Mean', 'STD', 'Cp', 'Cpk', '等级', '尾组',
      '类型', '行号', 'Serial', '数值', '越限方向',
    ])
    expect(detail.match(/<el-table(?=\s|>)/g)).toHaveLength(2)
    expect(detail.match(/size="small"/g)).toHaveLength(2)
    expect(detail.match(/class="dp-table-dense"/g)).toHaveLength(2)
    expect(detail.match(/max-height="\d+"/g)).toHaveLength(2)
    const presentation = source('components/spc/spcPresentation.ts')
    expect(presentation).toContain('response.violations.map')
    expect(detail).toContain("from './spcPresentation'")
    expect(detail).toContain('capabilityDetailRows(props.capability)')
    expect(detail).toContain('imrDetailRows(props.imr)')
  })
  it('最大化与页面样式只使用语义 token，light/night 对称', () => {
    const css = source('components/spc/spc.css')
    expect(css).toContain('position: fixed')
    expect(css).toContain('inset:')
    expect(css).toMatch(/z-index:\s*\d+/)
    for (const token of ['var(--bg-2)', 'var(--border-2)', 'var(--shadow-lg)', 'var(--text-2)', 'var(--p-fs-dense)']) {
      expect(css).toContain(token)
    }
    expect(css).not.toMatch(/\[data-theme=["']night["']\]|#[0-9a-fA-F]{3,8}\b/)
  })
})
