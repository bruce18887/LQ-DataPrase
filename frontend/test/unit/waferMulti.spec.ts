import { describe, expect, it } from 'vitest'

import {
  buildWaferExportParams,
  normalizeWaferMulti,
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

describe('waferMultiTitle：每片图的标题', () => {
  it('优先显示名（去空白），回退文件名', () => {
    expect(waferMultiTitle({ file_id: 1, filename: 'a.csv' }, 0)).toBe('a.csv')
    expect(waferMultiTitle({ file_id: 1, filename: 'a.csv', display_name: ' 一片 ' }, 0)).toBe('一片')
  })

  it('无文件名回退「图 N」（1 基，与展示序号一致）', () => {
    expect(waferMultiTitle({ file_id: 1 }, 0)).toBe('图 1')
    expect(waferMultiTitle(null, 2)).toBe('图 3')
  })
})
