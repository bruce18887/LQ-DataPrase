import { ref, type Ref } from 'vue'
import { ElMessage } from 'element-plus'
import { combinationsApi } from '../../../api/combinations'
import { datafilesApi } from '../../../api/datafiles'

export type CombineSubmitPayload =
  | { kind: 'lab'; combinationId: number | null; newName?: string }
  | { kind: 'batch'; batchName: string; batchNo?: string }

interface UseFileCombineOptions {
  selectedIds: Ref<number[]>
  onDone: (combinedCount?: number) => void | Promise<void>
  onOpenCombination: (id: number) => void
}

export function useFileCombine({
  selectedIds,
  onDone,
  onOpenCombination,
}: UseFileCombineOptions) {
  const visible = ref(false)
  const batchNames = ref<string[]>([])

  async function open() {
    if (selectedIds.value.length === 0) {
      ElMessage.warning('请先勾选要组合的文件')
      return
    }
    try {
      const { data } = await datafilesApi.listBatchDirs()
      const dirs = Array.isArray(data) ? data : []
      batchNames.value = dirs.filter((dir) => dir.registered).map((dir) => dir.name)
    } catch {
      batchNames.value = []
    }
    visible.value = true
  }

  async function submit(payload: CombineSubmitPayload) {
    try {
      if (payload.kind === 'lab') {
        let combinationId = payload.combinationId
        if (combinationId == null && payload.newName) {
          const { data } = await combinationsApi.create({
            name: payload.newName,
            kind: 'lab',
          })
          combinationId = data.id
        }
        if (combinationId == null) return
        await datafilesApi.assignCombination({
          fileIds: [...selectedIds.value],
          combinationId,
        })
        ElMessage.success(`已将 ${selectedIds.value.length} 个文件加入普通组合`)
        visible.value = false
        await onDone()
        return
      }

      const { data } = await datafilesApi.combineFiles(
        [...selectedIds.value],
        payload.batchName,
        payload.batchNo ? { batchNo: payload.batchNo } : {},
      )
      ElMessage.success(`已组合 ${data.combined} 个文件为批次「${data.batch_name}」`)
      visible.value = false
      await onDone(data.combined)
      const combinationId = data.files?.[0]?.combination_id ?? null
      if (combinationId != null) onOpenCombination(combinationId)
    } catch {
      // 错误 toast 由 axios 拦截器统一处理；失败时保留弹窗供修正。
    }
  }

  return { visible, batchNames, open, submit }
}
