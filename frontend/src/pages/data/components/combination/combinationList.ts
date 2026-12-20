import type { DataCombination } from '../../../../types'

export type CombinationKindFilter = 'all' | 'lab' | 'batch'

export interface CombinationListFilter {
  keyword?: string
  kind?: CombinationKindFilter
}

export function filterCombinations(
  combinations: DataCombination[],
  filter: CombinationListFilter = {},
): DataCombination[] {
  const keyword = (filter.keyword ?? '').trim().toLowerCase()
  const kind = filter.kind ?? 'all'
  return combinations.filter((combination) => {
    if (kind !== 'all' && combination.kind !== kind) return false
    if (!keyword) return true
    const haystack = `${combination.name} ${combination.batch_name ?? ''}`.toLowerCase()
    return haystack.includes(keyword)
  })
}
