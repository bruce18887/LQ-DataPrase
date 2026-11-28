import { describe, expect, it } from 'vitest'

import type { DataCombination, DataFile } from '../../src/types'
import { summarizeCombinations } from '../../src/pages/data/components/combination/combinationStats'

const combo = (id: number, kind: 'lab' | 'batch', fileCount: number) =>
  ({ id, kind, file_count: fileCount }) as DataCombination
const file = (id: number, combinationId: number | null, fileType: 'single' | 'batch') =>
  ({ id, combination_id: combinationId, file_type: fileType }) as DataFile

describe('summarizeCombinations', () => {
  it('汇总组合数、批次组合数、组合内文件数与未分组单文件数', () => {
    expect(summarizeCombinations(
      [combo(1, 'lab', 3), combo(2, 'batch', 5)],
      [file(1, 1, 'single'), file(2, null, 'single'), file(3, null, 'batch')],
    )).toEqual({ total: 2, batch: 1, files: 8, ungrouped: 1 })
  })
})
