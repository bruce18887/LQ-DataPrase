import { describe, expect, it } from 'vitest'
import {
  COMBINATION_KIND_LABELS,
  combinationKindLabel,
  filterLabCombinations,
  isBatchCombination,
} from '../../src/utils/combinationKind'

describe('combinationKind', () => {
  it('两类组合有明确文案', () => {
    expect(COMBINATION_KIND_LABELS.lab).toBe('普通组合')
    expect(COMBINATION_KIND_LABELS.batch).toBe('批次组合')
  })

  it('只筛出普通组合', () => {
    const rows = [{ id: 1, kind: 'lab' }, { id: 2, kind: 'batch' }]
    expect(filterLabCombinations(rows).map((row) => row.id)).toEqual([1])
  })

  it('识别批次组合', () => {
    expect(isBatchCombination({ kind: 'batch' })).toBe(true)
    expect(isBatchCombination({ kind: 'lab' })).toBe(false)
    expect(isBatchCombination(null)).toBe(false)
  })

  it('未知类型回退为普通组合', () => {
    expect(combinationKindLabel('batch')).toBe('批次组合')
    expect(combinationKindLabel(undefined)).toBe('普通组合')
  })
})
