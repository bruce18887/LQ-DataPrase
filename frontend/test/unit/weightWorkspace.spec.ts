import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { buildWorkspaceForm, weightApi } from '../../src/api/weight'
import { downloadBlob } from '../../src/utils/download'
import { assignSourceId, compareMetrics, toggleOverlay } from '../../src/pages/weight/weightWorkspaceTypes'
import { useWeightStore } from '../../src/stores/weight'
import { MAX_TEXT_BYTES, describeSourceError } from '../../src/pages/weight/composables/weightErrorText'
import { useWeightWorkspace } from '../../src/pages/weight/composables/useWeightWorkspace'
import type { WeightWorkspaceDocDto } from '../../src/pages/weight/weightWorkspaceTypes'

// T2 是 node 环境：主题 store 建店即 touch document/localStorage，下载器要 DOM，
// 两者都在这里换成薄桩，判据只盯编排层交给 api/用户的东西。
vi.mock('../../src/utils/echarts-theme', () => ({
  useEChartsTheme: () => ({
    isDark: { value: false },
    colors: { value: { seriesColors: ['#111111'], textColor: '#222222' } },
  }),
}))
vi.mock('../../src/utils/download', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/download')>()
  return { ...actual, downloadBlob: vi.fn() }
})
vi.mock('../../src/pages/weight/reportSsr', () => ({
  renderReportSvgs: vi.fn(() => []),
}))

function mkFile(name = 'a.txt') {
  return new File(['double A[1] = {1.0};'], name, { type: 'text/plain' })
}

function mkDoc(): WeightWorkspaceDocDto {
  const scope = { mean: [0], stats: { n: [1], mean: [0], std: [null], min: [0], max: [0], missing: [0] }, flip: null }
  return {
    sources: [],
    items: [
      { name: 'A', width: 3, unit: '', flip_hint: null, excluded_chips: [], series: [
        { name: 'A', display: 'A', source_id: 's1', group: 1, values: [0], decimals: 5 },
        { name: 'B', display: 'B', source_id: 's1', group: 1, values: [0], decimals: 5 },
      ], combined: scope, groups: { '1': scope, '2': scope } },
      { name: 'C', width: 1, unit: '', flip_hint: null, excluded_chips: [], series: [], combined: scope, groups: { '1': scope, '2': scope } },
    ],
    code_max: 2,
    counters: { items: 2, series: 2, dut: 0, filtered_values: 0, missing_cells: 0 },
    quality: { item_consistency: { item_count: 2, inconsistent: false, per_source: [], partial_items: [] }, missing_patterns: [] },
  }
}

describe('buildWorkspaceForm', () => {
  it('serializes sources and appends files in order', () => {
    const form = buildWorkspaceForm(
      [{ id: 's1', name: 'a.txt', group: 1, file: mkFile('a.txt') },
       { id: 's2', name: 'b.csv', group: 2, file: mkFile('b.csv') }],
      { options: { exclude_outliers: true }, scope: 'all' },
    )
    const payload = JSON.parse(String(form.get('payload')))
    expect(payload.sources).toEqual([
      { id: 's1', filename: 'a.txt', group: 1 },
      { id: 's2', filename: 'b.csv', group: 2 },
    ])
    expect(payload.options).toEqual({ exclude_outliers: true })
    expect(payload.scope).toBe('all')
    expect(form.getAll('files')).toHaveLength(2)
  })
})

describe('workspace helpers', () => {
  it('assignSourceId finds the next free sN', () => {
    expect(assignSourceId([])).toBe('s1')
    expect(assignSourceId([{ id: 's1' }, { id: 's3' }])).toBe('s2')
  })
  it('toggleOverlay adds, removes and caps at limit', () => {
    expect(toggleOverlay([], 'a')).toEqual(['a'])
    expect(toggleOverlay(['a', 'b'], 'a')).toEqual(['b'])
    expect(toggleOverlay(['a', 'b', 'c', 'd'], 'e')).toEqual(['a', 'b', 'c', 'd'])
  })
  it('describeSourceError maps machine codes to Chinese', () => {
    expect(describeSourceError('weight_unsupported_file')).toContain('无法识别')
    expect(describeSourceError('weight_length_mismatch',
      { line: 3, name: 'A', declared: 2, actual: 1 })).toContain('第 3 行')
    expect(describeSourceError('weight_bad_encoding')).toContain('编码')
    expect(describeSourceError('weight_missing_values')).toContain('缺失')
  })
})

describe('weight store v2', () => {
  beforeEach(() => setActivePinia(createPinia()))
  it('assigns default groups 1/2 and mutates sources immutably', () => {
    const store = useWeightStore()
    store.addSources([mkFile('a.txt')])
    expect(store.sources.map((s) => s.group)).toEqual([1])
    store.addSources([mkFile('b.txt')])
    expect(store.sources.map((s) => s.group)).toEqual([1, 2])
    store.addSources([mkFile('c.txt')])
    expect(store.sources.map((s) => s.group)).toEqual([1, 2, 1])
    store.setSourceGroup(store.sources[0].id, 2)
    expect(store.sources[0].group).toBe(2)
    store.removeSource(store.sources[1].id)
    expect(store.sources).toHaveLength(2)
  })
  it('clear resets doc and names; removing the last source clears doc', () => {
    const store = useWeightStore()
    store.addSources([mkFile('a.txt')])
    store.setDoc(mkDoc())
    store.groupNames[1] = '旧版'
    store.removeSource(store.sources[0].id)
    expect(store.doc).toBeNull()
    store.addSources([mkFile('a.txt')])
    store.setDoc(mkDoc())
    store.clear()
    expect(store.sources).toEqual([])
    expect(store.groupNames).toEqual({ 1: '', 2: '' })
    expect(store.excludeOutliers).toBe(false)
  })
  it('setDoc resets view state but keeps sources', () => {
    const store = useWeightStore()
    store.addSources([mkFile('a.txt')])
    store.showMean = false
    store.overlays = { 0: ['s1:0'] }
    store.visibleBatches = [1]
    store.setDoc(mkDoc())
    expect(store.visible).toEqual([0, 1])
    expect(store.visibleSlots).toEqual([0, 1])
    expect(store.overlays).toEqual({})
    expect(store.showMean).toBe(true)
    expect(store.visibleBatches).toEqual([1, 2])
    expect(store.sources).toHaveLength(1)
  })
})

function payloadOf(form: FormData): Record<string, any> {
  return JSON.parse(String(form.get('payload')))
}

/** File.size 是只读 getter：这里按值覆写，避免为制造超限真的分配 20MB 内存。 */
function oversize(name: string): File {
  const f = mkFile(name)
  Object.defineProperty(f, 'size', { value: MAX_TEXT_BYTES + 1 })
  return f
}

describe('useWeightWorkspace', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => vi.restoreAllMocks())

  it('export payloads carry custom group names for xlsx / trimtable / csv', async () => {
    const store = useWeightStore()
    store.addSources([mkFile('a.txt')])
    store.setDoc(mkDoc())
    store.groupNames = { 1: '旧版', 2: '新版' }

    const reply = { data: new Blob(['x']), headers: {} } as any
    const xlsx = vi.spyOn(weightApi, 'exportXlsx').mockResolvedValue(reply)
    const trim = vi.spyOn(weightApi, 'exportTrimTable').mockResolvedValue(reply)
    const csv = vi.spyOn(weightApi, 'exportCsv').mockResolvedValue(reply)

    const ws = useWeightWorkspace()
    await ws.exportXlsx()
    await ws.exportTrimTable()
    await ws.exportCsv('compare')

    expect(payloadOf(xlsx.mock.calls[0][0]).group_names).toEqual({ 1: '旧版', 2: '新版' })
    expect(payloadOf(trim.mock.calls[0][0]).group_names).toEqual({ 1: '旧版', 2: '新版' })
    expect(payloadOf(csv.mock.calls[0][0]).group_names).toEqual({ 1: '旧版', 2: '新版' })
    expect(vi.mocked(downloadBlob)).toHaveBeenCalledTimes(3)
  })

  it('keeps the oversize notice after a mixed drop parses successfully', async () => {
    const parse = vi.spyOn(weightApi, 'workspaceParse').mockResolvedValue({ data: mkDoc() } as any)
    const ws = useWeightWorkspace()
    await ws.addFiles([oversize('big.txt'), mkFile('ok.txt')])
    expect(parse).toHaveBeenCalledTimes(1)
    expect(ws.store.sources.map((s) => s.name)).toEqual(['ok.txt'])
    expect(ws.store.doc).not.toBeNull()
    expect(ws.store.errorText).toContain('big.txt 超出大小上限（20MB）')
  })

  it('writes the notice when every dropped file is oversize and skips parsing', async () => {
    const parse = vi.spyOn(weightApi, 'workspaceParse')
    const ws = useWeightWorkspace()
    await ws.addFiles([oversize('big.txt')])
    expect(parse).not.toHaveBeenCalled()
    expect(ws.store.sources).toEqual([])
    expect(ws.store.errorText).toContain('big.txt 超出大小上限（20MB）')
  })

  it('keeps the parse error instead of the oversize notice when parsing fails', async () => {
    vi.spyOn(weightApi, 'workspaceParse').mockRejectedValue(new Error('boom'))
    const ws = useWeightWorkspace()
    await ws.addFiles([oversize('big.txt'), mkFile('ok.txt')])
    expect(ws.store.errorText).toBe('boom')
  })

  it('sends report HTML as a file part instead of a payload field', async () => {
    const store = useWeightStore()
    store.addSources([mkFile('a.txt')])
    store.setDoc(mkDoc())
    const reply = { data: new Blob(['<html>']), headers: {} } as any
    const report = vi.spyOn(weightApi, 'exportReport').mockResolvedValue(reply)
    const ws = useWeightWorkspace()
    expect(await ws.exportReport('T')).toBe(true)
    const form = report.mock.calls[0][0]
    const payload = payloadOf(form)
    expect(payload.title).toBe('T')
    expect(payload.report_html).toBeUndefined()
    const part = form.get('report') as File
    expect(part).toBeTruthy()
    expect(part.name).toBe('report.html')
    expect(await part.text()).toContain('<html')
  })
})

describe('compareMetrics', () => {
  it('computes max/mean abs diff and max relative diff', () => {
    const scope = (mean: (number | null)[]) => ({
      mean,
      stats: { n: mean.map(() => 1), mean, std: mean.map(() => null),
        min: mean, max: mean, missing: mean.map(() => 0) },
      flip: null,
    })
    const item = {
      name: 'A', width: 2, unit: '', flip_hint: null, excluded_chips: [],
      series: [
        { name: 'a', display: 'a', source_id: 's1', group: 1 as const, values: [0.1, 0.2], decimals: 5 },
        { name: 'b', display: 'b', source_id: 's2', group: 2 as const, values: [0.3, 0.5], decimals: 5 },
      ],
      combined: scope([0.2, 0.35]),
      groups: { '1': scope([0.1, 0.2]), '2': scope([0.3, 0.5]) },
    }
    const m = compareMetrics(item)!
    expect(m.n1).toBe(1)
    expect(m.n2).toBe(1)
    expect(m.maxAbsDiff).toBeCloseTo(0.3)
    expect(m.meanAbsDiff).toBeCloseTo(0.25)
    expect(m.maxRelDiffPct).toBeCloseTo(66.6667, 2)
  })
  it('returns null when one group has no data', () => {
    const scope = (mean: (number | null)[]) => ({
      mean,
      stats: { n: mean.map(() => 1), mean, std: mean.map(() => null),
        min: mean, max: mean, missing: mean.map(() => 0) },
      flip: null,
    })
    const item = {
      name: 'A', width: 1, unit: '', flip_hint: null, excluded_chips: [],
      series: [{ name: 'a', display: 'a', source_id: 's1', group: 1 as const, values: [0.1], decimals: 5 }],
      combined: scope([0.1]), groups: { '1': scope([0.1]), '2': scope([null]) },
    }
    expect(compareMetrics(item)).toBeNull()
  })
})
