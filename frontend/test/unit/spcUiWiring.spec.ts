import { describe, expect, it } from 'vitest'
import {
  capabilityFixture,
  downsampledImrFixture,
  imrFixture,
  scriptExports,
  source,
} from './spcTestUtils'

describe('SPC 页面与文件选择器接线', () => {
  it('AnalysisPage 恢复四个分析 tab，SPC 不再是页签', () => {
    const page = source('AnalysisPage.vue')
    expect(page.match(/<el-tab-pane\b/g)).toHaveLength(4)
    expect(page).not.toContain('SpcTab')
    expect(page).toContain('4 个 tab')
  })

  it('AnalysisFilePicker 保留 spc scope，同时保留既有 data/popper 契约', () => {
    const picker = source('components/AnalysisFilePicker.vue')
    expect(picker).toMatch(/type PickerScope = [^\n]*'spc'/)
    expect(picker).toContain(':data-file-picker="scope"')
    expect(picker).toContain(':popper-class="popperClass"')
  })

  it('SpcTab 用顶部工具栏 + 摘要条 + 全宽图表，不再使用左 5/右 19 布局', () => {
    const tab = source('components/spc/SpcTab.vue')
    expect(tab).toContain('data-testid="spc-tab"')
    expect(tab).toContain('computed(() => props.files)')
    expect(tab).toContain('useSpc(files)')
    for (const name of [
      'fileId', 'params', 'selectedParam', 'loading', 'bucketSize', 'bin1Only',
      'exclusionRules', 'capability', 'imr', 'reload', 'paramLimits', 'excludedCount',
    ]) expect(tab).toContain(name)
    expect(tab).not.toContain('AnalysisTabLayout')
    expect(tab).not.toContain('left-panel-span')
    expect(tab).toContain('data-testid="spc-toolbar"')
    expect(tab).toContain('class="spc-toolbar dp-analysis-toolbar"')
    expect(tab).toContain('data-testid="spc-beta-badge"')
    expect(tab).toContain('Beta')
    expect(tab).toMatch(/<SpcControls[\s\S]*?\/>/)
    expect(tab).toMatch(/<SpcSummaryStrip[\s\S]*?\/>/)
    expect(tab).toMatch(/spc-capability-frame[\s\S]*?spc-imr-frame[\s\S]*?<SpcDetailTable/)
    expect(tab).toContain('请选择参数')
    expect(tab).toContain('现行总体 σ 口径（ddof=0）')
  })

  it('SpcControls 精确 props/emits，横向排列且绑定文件、参数、分桶、Bin1、排除规则', () => {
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
    expect(controls).not.toContain('<el-card')
    expect(controls).toContain('scope="spc"')
    expect(controls).toContain('block')
    expect(controls).toContain('inline')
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

describe('SPC 中性空态与摘要条', () => {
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

  it('I-MR 卡头副标题随降采样追加抽样说明', async () => {
    const { imrFrameSubtitle } = await scriptExports('components/spc/SpcTab.vue')
    expect(imrFrameSubtitle(null)).toBe('全量数据计算控制限 · 超出 3σ 的点标红')
    expect(imrFrameSubtitle(imrFixture())).toBe('全量数据计算控制限 · 超出 3σ 的点标红')
    expect(imrFrameSubtitle(downsampledImrFixture()))
      .toBe('全量数据计算控制限 · 超出 3σ 的点标红 · 图表抽样 20/100')
  })

  it('摘要条同时读能力与 I-MR 摘要，字段齐全且走 4 位小数', () => {
    const strip = source('components/spc/SpcSummaryStrip.vue')
    expect(strip).toContain('data-testid="spc-summary"')
    expect(strip).toContain('capabilitySummary')
    expect(strip).toContain('imrSummary')
    expect(strip).toContain('formatSpcMetric')
    for (const label of ['规格限', '分桶', 'Cpk 最低', 'Cpk 中位', '低阈值桶', 'I 越限', 'MR 越限']) {
      expect(strip).toContain(label)
    }
    expect(strip).toContain('downsampled')
    expect(strip).toContain('图表抽样')
  })
})

describe('SPC 图表与明细静态契约', () => {
  it('能力图与 I-MR 图都消费外移的纯函数 option 构建器与 toolbox', () => {
    const capability = source('components/spc/CapabilityTrendChart.vue')
    const imr = source('components/spc/ImrChart.vue')
    expect(capability).toContain("from '../../spc/capabilityChartOption'")
    expect(capability).toContain('buildCapabilityChartOption')
    expect(imr).toContain("from '../../spc/imrChartOption'")
    expect(imr).toContain('buildImrChartOption')
    for (const chart of [capability, imr]) {
      expect(chart).toContain('useChart')
      expect(chart).toContain('useEChartsTheme')
      expect(chart).toContain('buildSpcChartToolbox')
      expect(chart).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    }
    expect(capability).not.toContain('现行总体 σ 口径（ddof=0）')
    expect(capability).not.toContain('spc-chart-note')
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
    expect(detail).toContain("from './spcPresentation'")
    expect(detail).toContain('capabilityDetailRows(props.capability)')
    expect(detail).toContain('imrDetailRows(props.imr)')
  })

  it('页面样式只使用语义 token，工具栏可换行，卡片与仪表板同族', () => {
    const css = source('components/spc/spc.css')
    for (const token of ['var(--card)', 'var(--border)', 'var(--bg-3)', 'var(--shadow-sm)', 'var(--text-2)', 'var(--p-fs-dense)']) {
      expect(css).toContain(token)
    }
    expect(css).toContain('flex-wrap: wrap')
    expect(css).toContain('border-radius: 12px')
    expect(css).toContain('position: fixed')
    expect(css).toContain('z-index')
    expect(css).not.toMatch(/\[data-theme=["']night["']\]|#[0-9a-fA-F]{3,8}\b/)
  })
})
