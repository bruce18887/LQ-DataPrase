import { describe, expect, it } from 'vitest'
import {
  buildFileOptions,
  fileRank,
  matchFile,
  metaText,
  normalizeQuery,
  sortFiles,
} from '../../src/components/common/fileSelectModel'
import type { DataFile } from '../../src/types'

function file(id: number, filename: string, extra: Partial<DataFile> = {}): DataFile {
  return {
    id,
    filename,
    format_type: 'FT',
    file_type: 'single',
    batch_name: '',
    row_count: 0,
    col_count: null,
    program_name: '',
    status: 'ready',
    created_at: '',
    ...extra,
  }
}

describe('fileSelectModel', () => {
  it('normalizeQuery 去空白并转小写', () => {
    expect(normalizeQuery('  AbC ')).toBe('abc')
  })

  it('matchFile 命中 filename / program_name / batch_name，大小写不敏感', () => {
    const f = file(1, 'Alpha.csv', { program_name: 'P1', batch_name: 'B2' })
    expect(matchFile(f, 'alpha')).toBe(true)
    expect(matchFile(f, 'p1')).toBe(true)
    expect(matchFile(f, 'b2')).toBe(true)
    expect(matchFile(f, 'zzz')).toBe(false)
    expect(matchFile(f, '')).toBe(true)
  })

  it('matchFile 命中组合名和批次号', () => {
    const f = file(1, 'Alpha.csv', {
      combination_name: 'Gage Lab',
      batch_no: 'BE01-2608130015',
    })
    expect(matchFile(f, 'gage')).toBe(true)
    expect(matchFile(f, 'be01')).toBe(true)
  })

  it('fileRank 前缀 0 / 包含 1 / 其它 2', () => {
    expect(fileRank(file(1, 'Alpha'), 'al')).toBe(0)
    expect(fileRank(file(1, 'xAlpha'), 'al')).toBe(1)
    expect(fileRank(file(1, 'Beta'), 'al')).toBe(2)
  })

  it('sortFiles 无关键词保持原序；有关键词按 rank + localeCompare', () => {
    const files = [file(1, 'b'), file(2, 'A1'), file(3, 'A2')]
    expect(sortFiles(files, '', []).map((f) => f.id)).toEqual([1, 2, 3])
    expect(sortFiles(files, 'a', []).map((f) => f.id)).toEqual([2, 3, 1])
  })

  it('sortFiles 已选按选中顺序置顶，且其余项不重复', () => {
    const files = [file(1, 'one'), file(2, 'two'), file(3, 'three')]
    expect(sortFiles(files, '', [3, 1]).map((f) => f.id)).toEqual([3, 1, 2])
  })

  it('显示名参与匹配、排序与 label', () => {
    const f = { ...file(1, 'raw.csv'), display_name: '改名文件' }
    expect(matchFile(f as any, '改名')).toBe(true)
    expect(fileRank(f as any, '改名')).toBe(0)
    expect(buildFileOptions([f as any], '', [])[0].label).toBe('改名文件')
  })

  it('显示名匹配大小写不敏感', () => {
    const f = file(1, 'raw.csv', { display_name: 'Alpha' })
    expect(matchFile(f, 'alpha')).toBe(true)
  })

  it('sortFiles 同权重平局按显示名排序', () => {
    // 两行都只命中「其它字段」权重（2），filename 顺序与显示名顺序相反：
    // 平局若按 filename 排，结果会是 [2, 1]。
    const a = { ...file(1, 'z.csv'), display_name: 'A显示' }
    const b = { ...file(2, 'a.csv'), display_name: 'B显示' }
    const sorted = sortFiles([a as any, b as any] as any, '未命中', [])
    expect(sorted.map((f: any) => f.id)).toEqual([1, 2])
  })

  it('buildFileOptions 映射 value/label 并保留 file', () => {
    const files = [file(7, 'seven')]
    expect(buildFileOptions(files, '', [])).toEqual([
      { value: 7, label: 'seven', file: files[0] },
    ])
  })

  it('metaText 组合 program · format · 行数 · 大小 · 时间，空值跳过', () => {
    const f = file(1, 'a.csv', {
      program_name: 'P',
      format_type: 'FT',
      row_count: 12,
      file_size: 2048,
      created_at: '2026-11-21T10:00:00+08:00',
    })
    expect(metaText(f)).toContain('P · FT · 12 行')
    expect(metaText(file(2, 'b.csv'))).toBe('FT · 0 行')
  })

  it('metaText 批次号只对批次文件展示', () => {
    const single = file(1, 'a.csv', {
      combination_name: 'Gage Lab',
      batch_no: 'BE01-2608130015',
    })
    expect(metaText(single)).toContain('Gage Lab')
    // 单文件即使残留旧批次号也不展示（批次号只属于批次语境）。
    expect(metaText(single)).not.toContain('BE01-2608130015')

    const batch = file(2, 'b.csv', {
      file_type: 'batch',
      batch_name: 'LOT',
      batch_no: 'BE01-2608130015',
    })
    expect(metaText(batch)).toContain('BE01-2608130015')
  })

  it('组合富信息带类型前缀', () => {
    expect(metaText({ combination_name: 'gage', combination_kind: 'lab' } as DataFile))
      .toContain('普通组合 · gage')
    expect(metaText({ combination_name: 'FT-01', combination_kind: 'batch' } as DataFile))
      .toContain('批次组合 · FT-01')
  })
})
