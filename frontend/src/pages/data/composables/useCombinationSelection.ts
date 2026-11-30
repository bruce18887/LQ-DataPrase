import { ref } from 'vue'
import { combinationsApi } from '../../../api/combinations'
import type { DataCombination } from '../../../types'
import { dropStaleSelection } from '../../../utils/staleSelection'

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
      // F10：候选项就是筛选的合法域 —— 组合在别处被删掉后，筛选必须自己归零并重查一次。
      // 不这么做的话 `el-select-v2` 找不到 option，会把裸 id 当标签显示（判据见
      // `src/utils/staleSelection.ts`），列表继续按不存在的 id 过滤 ⇒ 一片空、还清不掉。
      // 走 catch 时**不**清：拿不到可信的列表就去动用户输入，等于把瞬时故障转嫁成他的丢失。
      const kept = dropStaleSelection(combinationFilter.value, combinations.value)
      if (kept !== combinationFilter.value) {
        combinationFilter.value = kept
        onFilterChange()
      }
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
