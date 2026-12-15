import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { WorkspaceSourceInput } from '../api/weight'
import { assignSourceId, maxSeriesCount } from '../pages/weight/weightWorkspaceTypes'
import type { GroupNames, WeightWorkspaceDocDto } from '../pages/weight/weightWorkspaceTypes'

/** 只活在本会话：刷新即丢（不落 localStorage）。 */
export const useWeightStore = defineStore('weight', () => {
  const sources = shallowRef<WorkspaceSourceInput[]>([])
  const doc = shallowRef<WeightWorkspaceDocDto | null>(null)
  const groupNames = ref<GroupNames>({ 1: '', 2: '' })
  const excludeOutliers = ref(false)
  const visible = ref<number[]>([])
  const visibleBatches = ref<number[]>([1, 2])
  const visibleSlots = ref<number[]>([])
  const overlays = ref<Record<number, string[]>>({})
  /** 明细表当前查看的测试项下标：换文档时必须归 0（`resetView`），否则旧下标会越界。 */
  const tableItemIndex = ref(0)
  const showMean = ref(true)
  const showLegend = ref(true)
  const errorText = ref('')
  const busy = ref(false)

  function resetView() {
    const d = doc.value
    visible.value = d ? d.items.map((_, i) => i) : []
    visibleBatches.value = [1, 2]
    visibleSlots.value = d ? Array.from({ length: maxSeriesCount(d) }, (_, i) => i) : []
    overlays.value = {}
    tableItemIndex.value = 0
    showMean.value = true
    showLegend.value = true
  }

  function setDoc(next: WeightWorkspaceDocDto) {
    doc.value = next
    errorText.value = ''
    resetView()
  }

  function addSources(files: File[]) {
    const next = [...sources.value]
    for (const file of files) {
      const group: 1 | 2 = next.length === 1 && next[0].group === 1 ? 2 : 1
      next.push({ id: assignSourceId(next), name: file.name, group, file })
    }
    sources.value = next
  }

  function removeSource(id: string) {
    const next = sources.value.filter((s) => s.id !== id)
    sources.value = next
    if (!next.length) {
      doc.value = null
      errorText.value = ''
      resetView()
    }
  }

  function setSourceGroup(id: string, group: 1 | 2) {
    sources.value = sources.value.map((s) => (s.id === id ? { ...s, group } : s))
  }

  function clear() {
    sources.value = []
    doc.value = null
    groupNames.value = { 1: '', 2: '' }
    excludeOutliers.value = false
    errorText.value = ''
    resetView()
  }

  return {
    sources, doc, groupNames, excludeOutliers, visible, visibleBatches, visibleSlots,
    overlays, tableItemIndex, showMean, showLegend, errorText, busy,
    setDoc, addSources, removeSource, setSourceGroup, clear, resetView,
  }
})
