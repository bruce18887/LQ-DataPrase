import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { buildWorkspaceForm } from '../../src/api/weight'
import { assignSourceId, toggleOverlay } from '../../src/pages/weight/weightWorkspaceTypes'
import { useWeightStore } from '../../src/stores/weight'
import { describeSourceError } from '../../src/pages/weight/composables/weightErrorText'
import type { WeightWorkspaceDocDto } from '../../src/pages/weight/weightWorkspaceTypes'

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
