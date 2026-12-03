import { describe, expect, it } from 'vitest'

import {
  buildWaferExportParams,
  normalizeWaferMulti,
  resolveExportMerge,
  waferMultiLimitError,
  waferMultiTitle,
} from '../../src/pages/analysis/composables/waferMulti'

describe('normalizeWaferMulti：多图响应归一', () => {
  it('merged 响应归一成单 map 并保留 files', () => {
    const r = normalizeWaferMulti({
      mode: 'merged',
      files: [{ file_id: 1, filename: 'a.csv' }],
      map: { points: [], stats: {}, wafer: {}, dedupe: { applied: false } },
      skipped: [],
    })
    expect(r.mode).toBe('merged')
    expect(r.maps).toHaveLength(1)
    expect(r.maps[0].wafer).toEqual({})
    expect(r.files).toEqual([{ file_id: 1, filename: 'a.csv' }])
  })

  it('separate 原样 map 列表，并带回 skipped', () => {
    const maps = [
      { file_id: 1, points: [] },
      { file_id: 2, points: [] },
    ]
    const r = normalizeWaferMulti({
      mode: 'separate',
      maps,
      skipped: [{ file_id: 3, filename: 'c.csv', reason: 'no_coord_columns' }],
    })
    expect(r.mode).toBe('separate')
    // 原样引用：归一不做逐项拷贝（逐片 map 可能上万点）
    expect(r.maps).toBe(maps)
    expect(r.files).toEqual([])
    expect(r.skipped).toHaveLength(1)
  })

  it('merged 缺 map（全被跳过前就 400 的另一形态）→ 空 maps，不伪造', () => {
    const r = normalizeWaferMulti({ mode: 'merged', files: [], skipped: [] })
    expect(r.maps).toEqual([])
  })

  it('merged 的 map 形状不对（数组/字符串）时不包成嵌套数组', () => {
    expect(normalizeWaferMulti({ mode: 'merged', map: [1, 2] }).maps).toEqual([])
    expect(normalizeWaferMulti({ mode: 'merged', map: 'nope' }).maps).toEqual([])
  })

  it('缺 mode（旧后端/防御）按 separate 处理，缺 skipped 为 []', () => {
    const r = normalizeWaferMulti({ maps: [{ file_id: 9 }] })
    expect(r.mode).toBe('separate')
    expect(r.maps).toHaveLength(1)
    expect(r.skipped).toEqual([])
  })
})

describe('buildWaferExportParams：导出参数', () => {
  it('去重保序并带 merge', () => {
    expect(buildWaferExportParams([2, 1, 2], true)).toEqual({ file_ids: [2, 1], merge: true })
  })

  it('空列表 / merge=false 形状稳定', () => {
    expect(buildWaferExportParams([], false)).toEqual({ file_ids: [], merge: false })
  })

  it('不改入参数组', () => {
    const ids = [3, 3, 2]
    buildWaferExportParams(ids, true)
    expect(ids).toEqual([3, 3, 2])
  })
})

describe('waferMultiTitle：每片图的标题取文件列表的显示名', () => {
  // 列表项即 WaferMultiMapSection 的 props.files（DataFile 子集）：
  // 后端 separate 的 map 只带 file_id/filename，display_name 只在列表里有
  const files = [
    { id: 1, filename: 'a.csv' },
    { id: 2, filename: 'b.csv', display_name: ' 二号 ' },
    { id: 3, filename: 'c.csv', display_name: '   ' },
  ]

  it('按 file_id 找到列表文件时用 fileDisplayName（显示名去空白优先）', () => {
    expect(waferMultiTitle({ file_id: 2, filename: 'old-name.csv' }, 0, files)).toBe('二号')
  })

  it('列表文件无显示名 / 显示名只有空白时回退该文件的文件名', () => {
    expect(waferMultiTitle({ file_id: 1 }, 0, files)).toBe('a.csv')
    expect(waferMultiTitle({ file_id: 3 }, 1, files)).toBe('c.csv')
  })

  it('找不到 file_id（列表未含该文件）回退 map.filename', () => {
    expect(waferMultiTitle({ file_id: 9, filename: 'gone.csv' }, 0, files)).toBe('gone.csv')
  })

  it('两者都没有回退「图 N」（1 基，与展示序号一致）', () => {
    expect(waferMultiTitle({ file_id: 9 }, 4, files)).toBe('图 5')
    expect(waferMultiTitle(null, 0, files)).toBe('图 1')
  })
})

describe('waferMultiLimitError：一次最多 9 片（后端 MAX_MULTI_WAFER_FILES）', () => {
  it('2–9 片不报错', () => {
    expect(waferMultiLimitError(2)).toBe('')
    expect(waferMultiLimitError(9)).toBe('')
  })

  it('超过 9 片返回本地提示（调用方据此不发请求）', () => {
    expect(waferMultiLimitError(10)).toBe('一次最多 9 片')
  })
})

describe('resolveExportMerge：合并只在「开放 + 勾选 + 多片」时生效', () => {
  it('showMerge 且勾选且 >1 片才合并', () => {
    expect(resolveExportMerge(true, true, 3)).toBe(true)
  })

  it('未开放合并 / 未勾选 / 不足 2 片一律 false', () => {
    expect(resolveExportMerge(false, true, 3)).toBe(false)
    expect(resolveExportMerge(true, false, 3)).toBe(false)
    expect(resolveExportMerge(true, true, 1)).toBe(false)
    expect(resolveExportMerge(true, true, 0)).toBe(false)
  })
})
