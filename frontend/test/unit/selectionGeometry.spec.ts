import { describe, it, expect } from 'vitest'
import {
  normalizeRect, intersectRects, normalizeRange, pickChips, mergeChips, mergeSerials,
  valueRangeWithOverflow, fixateSelection, subsetPanelTitle, buildSubsetRequest,
  type DataPoint,
} from '../../src/pages/analysis/composables/selectionGeometry'

describe('normalizeRect', () => {
  it(' sorts corners', () => {
    expect(normalizeRect({ x: 10, y: 20 }, { x: 2, y: 5 }))
      .toEqual({ x0: 2, y0: 5, x1: 10, y1: 20 })
  })
})

describe('intersectRects', () => {
  const a = { x0: 0, y0: 0, x1: 10, y1: 10 }
  it('returns overlap', () => {
    expect(intersectRects(a, { x0: 5, y0: 5, x1: 15, y1: 15 }))
      .toEqual({ x0: 5, y0: 5, x1: 10, y1: 10 })
  })
  it('returns null when disjoint', () => {
    expect(intersectRects(a, { x0: 20, y0: 20, x1: 30, y1: 30 })).toBeNull()
  })
  it('returns null for edge-only touch', () => {
    expect(intersectRects(a, { x0: 10, y0: 0, x1: 20, y1: 10 })).toBeNull()
  })
})

describe('normalizeRange', () => {
  it('orders ascending', () => {
    expect(normalizeRange(5, 2)).toEqual([2, 5])
    expect(normalizeRange(2, 5)).toEqual([2, 5])
  })
})

describe('pickChips', () => {
  const pts: DataPoint[] = [
    { x: 0, y: 1.0, serial: 1 },
    { x: 1, y: 2.0, serial: 2 },
    { x: 2, y: 3.0, serial: 3 },
    { x: 3, y: NaN, serial: 4 },
    // 同 serial 跨 Site：只有 y=10 的那颗在框内
    { x: 4, y: 10.0, serial: 5, site: 2 },
    { x: 4, y: 1.5, serial: 5, site: 1 },
  ]
  it('inclusive bounds on both axes，只返回框内点', () => {
    expect(pickChips(pts, [1, 2], [2.0, 3.0]))
      .toEqual([{ serial: 2 }, { serial: 3 }])
  })
  it('保留 site 点级身份（同 serial 不同 site 互不串联）', () => {
    expect(pickChips(pts, [4, 4], [9, 11])).toEqual([{ serial: 5, site: 2 }])
  })
  it('skips non-finite y', () => {
    expect(pickChips(pts, [0, 4], [0, 11]).map((c) => c.serial)).toEqual([1, 2, 3, 5, 5])
  })
  it('empty when out of range', () => {
    expect(pickChips(pts, [10, 20], [0, 10])).toEqual([])
  })
})

describe('mergeChips', () => {
  it('按 (site, serial) 去重并保留首见顺序', () => {
    expect(mergeChips([
      [{ site: 1, serial: 4 }],
      [{ site: 1, serial: 4 }, { site: 2, serial: 4 }],
      [{ site: 1, serial: 5 }],
    ])).toEqual([
      { site: 1, serial: 4 }, { site: 2, serial: 4 }, { site: 1, serial: 5 },
    ])
  })
  it('number 与 string 身份互不相等（严格类型）', () => {
    expect(mergeChips([
      [{ site: 1, serial: 4 }], [{ site: '1', serial: 4 }],
      [{ site: 1, serial: '4' }], [{ serial: 4 }, { serial: '4' }],
    ])).toEqual([
      { site: 1, serial: 4 }, { site: '1', serial: 4 },
      { site: 1, serial: '4' }, { serial: 4 }, { serial: '4' },
    ])
  })
})

describe('mergeSerials', () => {
  it('dedupes preserving first-seen order', () => {
    expect(mergeSerials([[3, 1], [1, 2], [3]])).toEqual([3, 1, 2])
  })
})

describe('valueRangeWithOverflow (D6)', () => {
  const centers = [-0.1, 0.5, 1.0, 1.5, 2.1] // [0]=underflow, [-1]=overflow
  it('normal range unchanged', () => {
    expect(valueRangeWithOverflow(0.4, 1.2, centers)).toEqual({ lo: 0.4, hi: 1.2 })
  })
  it('hi reaching overflow center → null', () => {
    expect(valueRangeWithOverflow(0.4, 2.1, centers)).toEqual({ lo: 0.4, hi: null })
  })
  it('lo reaching underflow center → null', () => {
    expect(valueRangeWithOverflow(-0.1, 1.2, centers)).toEqual({ lo: null, hi: 1.2 })
  })
  it('both edges → both null', () => {
    expect(valueRangeWithOverflow(-0.1, 2.1, centers)).toEqual({ lo: null, hi: null })
  })
  it('short centers array leaves range unchanged', () => {
    expect(valueRangeWithOverflow(0.4, 2.1, [1.0])).toEqual({ lo: 0.4, hi: 2.1 })
  })
})

describe('fixateSelection（value_range 固化：chips 优先 → serials 兼容 → 冻结）', () => {
  const range = { kind: 'value_range' as const, lo: 9, hi: null }

  // 需求 4：响应同时带 chips 与 serials 时必须优先 chips —— 否则同一 serial 跨 Site
  // 会退化成整列点亮（(site, serial) 才是真实数据的芯片身份）。
  it('chips 与 serials 同时存在 → 优先 chips（点级身份），site_col 透传', () => {
    const out = fixateSelection(range, {
      selection_chips: [{ site: 2, serial: 4 }, { site: 2, serial: 5 }],
      selection_site_col: 'Site_No',
      selection_serials: [4, 5],
      selection_serial_col: 'Serial_No',
    })
    expect(out).toEqual({
      kind: 'chips',
      chips: [{ site: 2, serial: 4 }, { site: 2, serial: 5 }],
      serial_col: 'Serial_No',
      site_col: 'Site_No',
    })
    // 纯函数：不改原选区
    expect(range).toEqual({ kind: 'value_range', lo: 9, hi: null })
  })
  it('chips 无 selection_site_col → site_col 为 undefined（无 Site 文件只带 serial）', () => {
    const out = fixateSelection(range, {
      selection_chips: [{ serial: 4 }],
      selection_serial_col: 'Serial_No',
    })
    expect(out).toEqual({ kind: 'chips', chips: [{ serial: 4 }], serial_col: 'Serial_No' })
    expect((out as { site_col?: string }).site_col).toBeUndefined()
  })
  it('value_range + 非空 serials（含 serial_col）→ serials 选区', () => {
    const out = fixateSelection(range, { selection_serials: [4, 5, 6], selection_serial_col: 'Serial_No' })
    expect(out).toEqual({ kind: 'serials', serials: [4, 5, 6], serial_col: 'Serial_No' })
    // 纯函数：不改原选区
    expect(range).toEqual({ kind: 'value_range', lo: 9, hi: null })
  })
  it('value_range + 非空 serials（无 serial_col）→ serials 选区，serial_col 缺席', () => {
    const out = fixateSelection(range, { selection_serials: [4, 5, 6] })
    expect(out).toEqual({ kind: 'serials', serials: [4, 5, 6] })
    expect((out as { serial_col?: string }).serial_col).toBeUndefined()
  })
  it('字符串 serials 原样透传（契约允许 str）', () => {
    expect(fixateSelection(range, { selection_serials: ['A1', 'B2'], selection_serial_col: 'QR_Code' }))
      .toEqual({ kind: 'serials', serials: ['A1', 'B2'], serial_col: 'QR_Code' })
  })
  it('chips 为空数组、serials 非空 → 回退 serials（旧响应口径）', () => {
    expect(fixateSelection(range, {
      selection_chips: [],
      selection_site_col: 'Site_No',
      selection_serials: [4, 5],
      selection_serial_col: 'Serial_No',
    })).toEqual({ kind: 'serials', serials: [4, 5], serial_col: 'Serial_No' })
  })
  it('chips 非数组、serials 非空 → 回退 serials（容错）', () => {
    expect(fixateSelection(range, { selection_chips: 'oops', selection_serials: [4] }))
      .toEqual({ kind: 'serials', serials: [4] })
  })
  it('value_range + 字段缺席 → 原样返回（同一引用，面板冻结）', () => {
    expect(fixateSelection(range, { results: {} })).toBe(range)
  })
  it('value_range + respData 为 null/undefined → 原样返回', () => {
    expect(fixateSelection(range, null)).toBe(range)
    expect(fixateSelection(range, undefined)).toBe(range)
  })
  it('value_range + 空数组 → 原样返回', () => {
    expect(fixateSelection(range, { selection_serials: [], selection_serial_col: 'Serial_No' })).toBe(range)
  })
  it('value_range + 非数组字段 → 原样返回（容错）', () => {
    expect(fixateSelection(range, { selection_serials: '4,5,6' })).toBe(range)
  })
  it('serials kind → 原样返回（不重复固化，即使响应带字段）', () => {
    const sel = { kind: 'serials' as const, serials: [1, 2], serial_col: 'Serial_No' }
    expect(fixateSelection(sel, { selection_serials: [4, 5, 6], selection_serial_col: 'Serial_No' })).toBe(sel)
  })
  it('chips kind → 原样返回（同一引用，即使响应又带 chips/serials）', () => {
    const sel = {
      kind: 'chips' as const,
      chips: [{ site: 1, serial: 4 }],
      serial_col: 'PART_ID',
      site_col: 'SITE_NUM',
    }
    expect(fixateSelection(sel, {
      selection_chips: [{ site: 2, serial: 9 }],
      selection_site_col: 'Site_No',
      selection_serials: [9],
      selection_serial_col: 'Serial_No',
    })).toBe(sel)
  })
})

describe('subsetPanelTitle', () => {
  it('value_range with unbounded hi', () => {
    expect(subsetPanelTitle('P1', { kind: 'value_range', lo: 9, hi: null }, 3))
      .toBe('P1 子集 · n=3 · [9, +∞]')
  })
  it('serials count', () => {
    expect(subsetPanelTitle('P1', { kind: 'serials', serials: [1, 2, 3] }, 3))
      .toBe('P1 子集 · n=3 · 3 颗序列')
  })
  it('chips count（点级身份按芯片计）', () => {
    expect(subsetPanelTitle('P1', {
      kind: 'chips',
      chips: [{ site: 1, serial: 4 }, { site: 2, serial: 4 }, { site: 1, serial: 5 }],
    }, 3)).toBe('P1 子集 · n=3 · 3 颗芯片')
  })
  it('null n while loading', () => {
    expect(subsetPanelTitle('P1', { kind: 'value_range', lo: 0, hi: 1 }, null))
      .toBe('P1 子集 · [0, 1]')
  })
  it('rounds float bounds for display', () => {
    expect(subsetPanelTitle('P1', { kind: 'value_range', lo: 0.30000000000000004, hi: 1.2000000000000002 }, 2))
      .toBe('P1 子集 · n=2 · [0.3, 1.2]')
  })
})

describe('buildSubsetRequest', () => {
  const ctx = {
    fileId: 7, ignoreNoLimit: true, ignoreNoTestValue: true, dataOnlyBin1: true,
    onlyFailTestItem: true, onlyLowCpk: true, iqrMultiplier: 2.0,
    cpkFiltered: true,
    chartConfig: ['limit', 'kde', 'kde_full'],
  }
  it('forces DR + null custom limits + carries selection', () => {
    const sel = { kind: 'value_range' as const, lo: 9, hi: null }
    const body = buildSubsetRequest(ctx, 'P1', sel)
    expect(body.file_id).toBe(7)
    expect(body.params).toEqual(['P1'])
    expect(body.range_type).toBe('DR')
    expect(body.custom_low).toBeNull()
    expect(body.custom_high).toBeNull()
    expect(body.data_only_bin1).toBe(true)
    expect(body.iqr_multiplier).toBe(2.0)
    expect(body.ignore_no_limit).toBe(true)
    expect(body.ignore_no_test_value).toBe(true)
    expect(body.only_fail_test_item).toBe(true)
    expect(body.only_low_cpk).toBe(true)
    expect(body.cpk_filtered).toBe(true)
    expect(body.selection).toEqual(sel)
  })
  it('chips 选区原样携带（点级载荷不丢 site/site_col）', () => {
    const sel = {
      kind: 'chips' as const,
      chips: [{ site: 1, serial: 4 }, { site: 2, serial: 4 }],
      serial_col: 'PART_ID',
      site_col: 'SITE_NUM',
    }
    const body = buildSubsetRequest(ctx, 'P1', sel)
    expect(body.selection).toEqual(sel)
  })
  it('kde_variant all when kde_full checked', () => {
    const body = buildSubsetRequest(ctx, 'P1', { kind: 'value_range', lo: 0, hi: 1 })
    expect(body.include_kde).toBe(true)
    expect(body.kde_variant).toBe('all')
  })
  it('kde_variant filtered when kde checked without kde_full', () => {
    const body = buildSubsetRequest({ ...ctx, chartConfig: ['limit', 'kde'] }, 'P1',
      { kind: 'value_range', lo: 0, hi: 1 })
    expect(body.include_kde).toBe(true)
    expect(body.kde_variant).toBe('filtered')
  })
  it('kde off when not configured', () => {
    const body = buildSubsetRequest({ ...ctx, chartConfig: ['limit'] }, 'P1',
      { kind: 'value_range', lo: 0, hi: 1 })
    expect(body.include_kde).toBe(false)
    expect(body.kde_variant).toBeNull()
  })
  it('子集请求继承排除规则', () => {
    const exclusions = [
      { kind: 'value_range' as const, param: 'VCC', lo: 1.2, hi: 1.8 },
    ]
    const body = buildSubsetRequest({
      fileId: 1,
      ignoreNoLimit: false,
      ignoreNoTestValue: false,
      dataOnlyBin1: false,
      onlyFailTestItem: false,
      onlyLowCpk: false,
      cpkFiltered: false,
      iqrMultiplier: 1.5,
      chartConfig: ['kde'],
      exclusions,
    }, 'VCC', { kind: 'value_range', lo: 2.0, hi: null })
    expect(body.exclusions).toEqual(exclusions)
  })
})