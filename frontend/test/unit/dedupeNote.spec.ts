import { describe, expect, it } from 'vitest'

import {
  formatDashboardDedupeNote,
  formatDedupeNote,
  formatDedupeSuffix,
} from '../../src/utils/dedupe'

// 后端五键同形（apps/analysis/services/statistics/helpers.py dedupe_by_coordinate）：
// 仪表板把同一份读数挂在 payload 顶层，其余响应挂在各自业务键旁。
const applied = {
  applied: true,
  rows_before: 17159,
  rows_after: 15103,
  removed: 2056,
  duplicate_coords: 2056,
}
const notApplied = {
  applied: false,
  rows_before: 2,
  rows_after: 2,
  removed: 0,
  duplicate_coords: 0,
}

describe('formatDedupeNote', () => {
  it('applied 时输出精确文案（removed / rows_after 原样入串）', () => {
    expect(formatDedupeNote(applied)).toBe(
      '已按坐标去重：2056 条重测记录取最新一次（共 15103 die）')
  })

  it('applied=false / 缺字段 / null / undefined 一律空串（非 CP 文件不渲染）', () => {
    expect(formatDedupeNote(notApplied)).toBe('')
    expect(formatDedupeNote({})).toBe('')
    expect(formatDedupeNote(null)).toBe('')
    expect(formatDedupeNote(undefined)).toBe('')
  })

  it('applied 但读数缺失或非有限值时不渲染，避免出现 undefined/NaN', () => {
    expect(formatDedupeNote({ applied: true, removed: 1 })).toBe('')
    expect(formatDedupeNote({ applied: true, removed: Number.NaN, rows_after: 3 })).toBe('')
  })
})

describe('formatDashboardDedupeNote', () => {
  it('applied 时输出仪表板短提示', () => {
    expect(formatDashboardDedupeNote(applied)).toBe('良率按 die 最新一次（去重 -2056）')
  })

  it('未应用或缺字段返回空串', () => {
    expect(formatDashboardDedupeNote(notApplied)).toBe('')
    expect(formatDashboardDedupeNote({})).toBe('')
    expect(formatDashboardDedupeNote(null)).toBe('')
  })
})

describe('formatDedupeSuffix', () => {
  it('applied 时输出矩阵 meta 后缀（自带分隔点）', () => {
    expect(formatDedupeSuffix(applied)).toBe('· 按 die 去重 -2056')
  })

  it('未应用或缺字段返回空串', () => {
    expect(formatDedupeSuffix(notApplied)).toBe('')
    expect(formatDedupeSuffix({})).toBe('')
    expect(formatDedupeSuffix(undefined)).toBe('')
  })
})
