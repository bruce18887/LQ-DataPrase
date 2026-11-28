import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import type { SpcCapabilityResponse, SpcImrResponse } from '../../src/types'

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
        total_n: 20, valid_n: 18, mean: 10, std: 0.5,
        cp: 2, cpk: null, cp_level: 'A', cpk_level: '—',
        is_tail: false, below_threshold: false,
      },
      {
        bucket_index: 1, row_start: 20, row_end: 25,
        serial_start: 'S021', serial_end: 'S026',
        total_n: 6, valid_n: 6, mean: 0, std: 0,
        cp: 0, cpk: 0, cp_level: 'D', cpk_level: 'D',
        is_tail: true, below_threshold: true,
      },
    ],
    summary: { total_rows: 26, valid_values: 24, bucket_count: 2 },
  }
}

function imrFixture(): SpcImrResponse {
  return {
    file_id: 1, filename: 'x.csv', param: 'P', excluded_row_count: 0, bin1_only: false,
    points: [
      { row_index: 2, serial: 'S003', value: 10 },
      { row_index: 8, serial: 'S009', value: 12 },
    ],
    moving_ranges: [
      { row_index: 5, value: 1 },
      { row_index: 8, value: 2 },
    ],
    limits: {
      i_cl: 11, i_ucl: 13, i_lcl: 9,
      mr_bar: 1.5, mr_cl: 1.5, mr_ucl: 4, mr_lcl: 0, sigma_hat: 1.33,
    },
    violations: [
      { kind: 'I', row_index: 2, reason: '高于 UCL', value: 99 },
      { kind: 'MR', row_index: 5, reason: '高于 UCL', value: 7 },
      { kind: 'I', row_index: 11, reason: '低于 LCL', value: 88 },
    ],
    insufficient_data: false,
    sampling: { total_points: 100, returned_points: 2, downsampled: true },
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
    expect([...props.matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1])).toEqual([
      'files', 'fileId', 'params', 'selectedParam', 'bucketSize', 'bin1Only',
      'exclusionRules', 'paramLimits', 'excludedCount', 'loading',
    ])
    expect([...emits.matchAll(/'([^']+)':/g)].map((m) => m[1])).toEqual([
      'update:fileId', 'update:selectedParam', 'update:bucketSize',
      'update:bin1Only', 'update:exclusionRules',
    ])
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
    expect(frame).toContain("maximized ? '⤡' : '⤢'")
    expect(frame).toContain("maximized ? '还原图表' : '最大化图表'")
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

  it('能力 tooltip 的行/Serial 范围正确，null 指标为 N/A，真实 0 仍为 0', async () => {
    const { capabilityTooltipHtml } = await scriptExports('components/spc/CapabilityTrendChart.vue')
    const [first, second] = capabilityFixture().points
    const firstHtml = capabilityTooltipHtml(first)
    expect(firstHtml).toContain('行范围: 1–20')
    expect(firstHtml).toContain('Serial 范围: 0–—')
    expect(firstHtml).toContain('总数: 20')
    expect(firstHtml).toContain('有效数: 18')
    expect(firstHtml).toContain('Mean: 10')
    expect(firstHtml).toContain('STD: 0.5')
    expect(firstHtml).toContain('Cp: 2')
    expect(firstHtml).toContain('Cpk: N/A')
    const secondHtml = capabilityTooltipHtml(second)
    expect(secondHtml).toContain('行范围: 21–26')
    expect(secondHtml).toContain('Serial 范围: S021–S026')
    expect(secondHtml).toContain('Mean: 0')
    expect(secondHtml).toContain('STD: 0')
    expect(secondHtml).toContain('Cp: 0')
    expect(secondHtml).toContain('Cpk: 0')
  })

  it('I-MR 两个轴共用原始 row_index+1 的排序去重并集，异常点保留', async () => {
    const { buildImrChartProjection } = await scriptExports('components/spc/ImrChart.vue')
    const projection = buildImrChartProjection(imrFixture())
    expect(projection.categories).toEqual([3, 6, 9, 12])
    expect(projection.iData).toEqual([[0, 10], [2, 12]])
    expect(projection.mrData).toEqual([[1, 1], [2, 2]])
    expect(projection.iViolationData).toEqual([[0, 99], [3, 88]])
    expect(projection.mrViolationData).toEqual([[1, 7]])
  })

  it('明细直接投影完整 violations，并按 row_index 回查 I point Serial', async () => {
    const { capabilityDetailRows, imrDetailRows, formatDetailValue } = await scriptExports('components/spc/SpcDetailTable.vue')
    const capabilityRows = capabilityDetailRows(capabilityFixture())
    expect(capabilityRows[0]).toMatchObject({
      bucket_number: 1, row_range: '1–20', serial_range: '0–—', cpk: '—', tail: '否',
    })
    expect(capabilityRows[1]).toMatchObject({
      bucket_number: 2, row_range: '21–26', serial_range: 'S021–S026', mean: '0', cpk: '0', tail: '是',
    })
    expect(imrDetailRows(imrFixture())).toEqual([
      { kind: 'I', row_number: 3, serial: 'S003', value: '99', reason: '高于 UCL' },
      { kind: 'MR', row_number: 6, serial: '—', value: '7', reason: '高于 UCL' },
      { kind: 'I', row_number: 12, serial: '—', value: '88', reason: '低于 LCL' },
    ])
    expect(formatDetailValue(null)).toBe('—')
    expect(formatDetailValue(undefined)).toBe('—')
    expect(formatDetailValue(Number.NaN)).toBe('—')
    expect(formatDetailValue(0)).toBe('0')
  })
})

describe('SPC 图表与明细静态契约', () => {
  it('能力图消费正确 spcModel 路径，保留 base 嵌套样式、阈值/尾组/低 Cpk 与 toolbox', () => {
    const chart = source('components/spc/CapabilityTrendChart.vue')
    expect(chart).toContain("from '../../spc/spcModel'")
    expect(chart).toContain('capabilityChartModel(response)')
    expect(chart).toContain('现行总体 σ 口径（ddof=0）')
    for (const token of ['useChart', 'useEChartsTheme', 'getBaseOption', 'buildChartToolbox', 'formatAxisValue', 'chartFontSize', 'fontFamily']) {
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
    expect(chart).toContain('buildChartToolbox(')
    expect(chart).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('I-MR 消费 imrChartModel，两个 xAxis 同源，limits=null 不画控制限且异常散点保留', () => {
    const chart = source('components/spc/ImrChart.vue')
    expect(chart).toContain("from '../../spc/spcModel'")
    expect(chart).toContain('imrChartModel(response)')
    expect(chart).toContain('buildImrChartProjection(response)')
    expect(chart).toContain('const rowCategories = projection.categories')
    expect(chart.match(/data: rowCategories/g)).toHaveLength(2)
    expect(chart).toContain('xAxisIndex: 0')
    expect(chart).toContain('xAxisIndex: 1')
    expect(chart).toContain('yAxisIndex: 0')
    expect(chart).toContain('yAxisIndex: 1')
    expect(chart).toContain('model.limits')
    expect(chart).toContain('model.violations')
    expect(chart).toContain('projection.iViolationData')
    expect(chart).toContain('projection.mrViolationData')
    expect(chart).toContain('reason')
    for (const token of ['useChart', 'useEChartsTheme', 'getBaseOption', 'buildChartToolbox', 'formatAxisValue', 'chartFontSize', 'fontFamily']) {
      expect(chart).toContain(token)
    }
    expect(chart).toContain('...base.tooltip')
    expect(chart).toContain('...base.xAxis')
    expect(chart).toContain('...base.yAxis')
    expect(chart).toContain('buildChartToolbox(')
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
    expect(detail).toContain('response.violations.map')
    expect(detail).toContain('formatDetailValue')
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
