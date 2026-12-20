import { describe, expect, it } from 'vitest'
import { filterCombinations } from '../../src/pages/data/components/combination/combinationList'
import type { DataCombination } from '../../src/types'

function combo(
  id: number,
  name: string,
  kind: 'lab' | 'batch' = 'lab',
  batchName = '',
): DataCombination {
  return {
    id,
    name,
    kind,
    batch_name: batchName,
    description: '',
    file_count: 0,
    batched_file_count: 0,
    unbatched_file_count: 0,
    created_at: '',
    updated_at: '',
  }
}

const rows = [
  combo(1, 'Gage 调试'),
  combo(2, 'Buyoff', 'lab'),
  combo(3, 'Batch A', 'batch', 'LOT-26061701'),
]

describe('filterCombinations', () => {
  it('无筛选条件时返回全部组合并保持原顺序', () => {
    const result = filterCombinations(rows)
    expect(result.map((item) => item.id)).toEqual([1, 2, 3])
    expect(filterCombinations(rows, { keyword: '   ', kind: 'all' }).map((item) => item.id))
      .toEqual([1, 2, 3])
  })

  it('关键词按名称匹配，大小写不敏感且忽略首尾空格', () => {
    expect(filterCombinations(rows, { keyword: '  gage ' }).map((item) => item.id)).toEqual([1])
  })

  it('关键词也匹配批次名', () => {
    expect(filterCombinations(rows, { keyword: 'lot-2606' }).map((item) => item.id)).toEqual([3])
  })

  it('类型筛选只返回对应 kind', () => {
    expect(filterCombinations(rows, { kind: 'batch' }).map((item) => item.id)).toEqual([3])
    expect(filterCombinations(rows, { kind: 'lab' }).map((item) => item.id)).toEqual([1, 2])
  })

  it('关键词与类型同时生效', () => {
    expect(filterCombinations(rows, { keyword: 'gage', kind: 'lab' }).map((item) => item.id))
      .toEqual([1])
    expect(filterCombinations(rows, { keyword: 'gage', kind: 'batch' })).toEqual([])
  })
})
