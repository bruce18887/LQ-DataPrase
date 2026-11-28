import { ref } from 'vue'
import { combinationsApi } from '../../../api/combinations'
import type { DataCombination } from '../../../types'

interface CombinationSelectionOptions {
  onFilterChange: () => void
}

/** 文件列表的组合选项与服务端筛选状态。 */
export function useCombinationSelection({ onFilterChange }: CombinationSelectionOptions) {
  const combinations = ref<DataCombination[]>([])
  const combinationFilter = ref<number | null>(null)

  async function loadCombinations() {
    try {
      const { data } = await combinationsApi.list()
      combinations.value = Array.isArray(data) ? data : []
    } catch {
      combinations.value = []
    }
  }

  function onCombinationFilterChange(value: number | null) {
    combinationFilter.value = value
    onFilterChange()
  }

  return {
    combinations,
    combinationFilter,
    loadCombinations,
    onCombinationFilterChange,
  }
}
