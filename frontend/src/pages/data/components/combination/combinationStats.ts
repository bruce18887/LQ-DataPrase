import type { DataCombination, DataFile } from '../../../../types'

export interface CombinationStats {
  total: number
  batch: number
  files: number
  ungrouped: number
}

export function summarizeCombinations(
  combinations: DataCombination[],
  files: DataFile[],
): CombinationStats {
  return {
    total: combinations.length,
    batch: combinations.filter((item) => item.kind === 'batch').length,
    files: combinations.reduce((sum, item) => sum + item.file_count, 0),
    ungrouped: files.filter((item) => item.combination_id == null && item.file_type === 'single').length,
  }
}
