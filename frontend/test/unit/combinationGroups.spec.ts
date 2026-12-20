import { describe, expect, it } from 'vitest'
import { groupCombinationFiles, sharedManagedTags } from '../../src/pages/data/components/combination/combinationGroups'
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

describe('groupCombinationFiles（2026-11-26 口径：批次号只属于批次语境）', () => {
  it('单文件即使带批次号也一律归入无批次', () => {
    const single = file(1, 'a.csv', { batch_no: 'gage_m_S1' })
    const groups = groupCombinationFiles([single])
    expect(groups.batched).toEqual([])
    expect(groups.unbatched.map((f) => f.id)).toEqual([1])
  })

  it('批次文件按 trim/lower 合并批次号并保留首个原始写法', () => {
    const a = file(1, 'a.csv', { file_type: 'batch', batch_name: 'LOT', batch_no: ' Lot-A ' })
    const b = file(2, 'b.csv', { file_type: 'batch', batch_name: 'LOT', batch_no: 'lot-a' })
    const c = file(3, 'c.csv', { file_type: 'batch', batch_name: 'LOT', batch_no: '' })
    const groups = groupCombinationFiles([a, b, c])
    expect(groups.batched).toHaveLength(1)
    expect(groups.batched[0].key).toBe('lot-a')
    expect(groups.batched[0].label).toBe('Lot-A')
    expect(groups.batched[0].files.map((f) => f.id)).toEqual([1, 2])
    expect(groups.unbatched.map((f) => f.id)).toEqual([3])
  })

  it('单文件与批次文件混排时无批次项保持原顺序', () => {
    const s1 = file(1, 's1.csv', { batch_no: 'legacy-lot' })
    const b1 = file(2, 'b1.csv', { file_type: 'batch', batch_name: 'LOT', batch_no: 'L1' })
    const s2 = file(3, 's2.csv')
    const groups = groupCombinationFiles([s1, b1, s2])
    expect(groups.batched.map((g) => g.key)).toEqual(['l1'])
    expect(groups.unbatched.map((f) => f.id)).toEqual([1, 3])
  })
})

describe('sharedManagedTags（分组内所有文件共享的系统标签）', () => {
  it('空列表与无 managed_tags 返回空', () => {
    expect(sharedManagedTags([])).toEqual([])
    expect(sharedManagedTags([file(1, 'a.csv'), file(2, 'b.csv')])).toEqual([])
  })

  it('全部文件共享的标签按首个文件的顺序返回，大小写与空白归一', () => {
    const rows = [
      file(1, 'a.csv', { managed_tags: [' BP01 ', 'BP01 / LOT-1'] }),
      file(2, 'b.csv', { managed_tags: ['bp01', 'BP01 / LOT-1'] }),
    ]
    expect(sharedManagedTags(rows)).toEqual(['BP01', 'BP01 / LOT-1'])
  })

  it('只返回所有文件共有的标签，缺标签的文件使交集为空', () => {
    const rows = [
      file(1, 'a.csv', { managed_tags: ['BP01', 'BP01 / LOT-1'] }),
      file(2, 'b.csv', { managed_tags: ['BP01'] }),
      file(3, 'c.csv', { managed_tags: [] }),
    ]
    expect(sharedManagedTags(rows)).toEqual([])
    expect(sharedManagedTags(rows.slice(0, 2))).toEqual(['BP01'])
  })

  it('首个文件重复标签只保留一次', () => {
    const rows = [
      file(1, 'a.csv', { managed_tags: ['BP01', 'bp01'] }),
      file(2, 'b.csv', { managed_tags: ['BP01'] }),
    ]
    expect(sharedManagedTags(rows)).toEqual(['BP01'])
  })
})
