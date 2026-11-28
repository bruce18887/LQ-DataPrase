import { type Ref, ref, watch } from 'vue'
import api from '../../../api'
import { useAsyncData } from '../../../composables/useAsyncData'
import { useCoalescedCall } from '../../../composables/useCoalescedCall'
import { toRequestExclusions, type ExclusionRule } from '../exclusionRules'

export function useQQPlot(
  getFileId: () => number | null,
  selectedParam: Ref<string>,
  enabled?: Ref<boolean>,
  dataOnlyBin1: Ref<boolean> = ref(false),
  // 敏感度由调用方 tab 自己持有（不再从全局 store 直读）
  iqrMultiplier: Ref<number> = ref(1.5),
  /** 请求级排除规则：变化即重发（与 useHistogram 同口径） */
  exclusions: Ref<ExclusionRule[]> = ref([]),
) {
  const { loading: qqLoading, data: qqResult, error: qqError, run } = useAsyncData<any>({
    silent: true,
  })

  async function loadQQPlotNow() {
    const fileId = getFileId()
    // 未真正发请求的分支也要清错误态，避免旧错误文案残留在占位区
    qqError.value = null
    if (!fileId || !selectedParam.value) {
      qqResult.value = null
      return
    }
    if (enabled && !enabled.value) {
      qqResult.value = null
      return
    }

    await run((signal) => api.post('/analysis/qqplot/', {
      file_id: fileId,
      param: selectedParam.value,
      data_only_bin1: dataOnlyBin1.value,
      // 敏感度在**发请求时**实时读 ref，不是挂载时快照——2026-09-02
      // 批次 3 修的就是「快照导致改了敏感度仍按 1.5 发请求」。后端
      // qqplot 此前忽略该字段（写死 1.5），现已贯穿到 detect_outliers_iqr。
      iqr_multiplier: iqrMultiplier.value,
      // 只发白名单字段（重建 + 拷贝，UI 侧状态不外泄）
      exclusions: toRequestExclusions(exclusions.value),
    }, { signal }))
  }

  // 连切测试项时只发第一次与最后一次（与 useHistogram 同档；理由见 useCoalescedCall）
  const loadQQPlot = useCoalescedCall(loadQQPlotNow, 150)

  // Auto-load when the selected parameter changes
  watch(selectedParam, () => loadQQPlot())
  // 敏感度变化 → 重发（与 useHistogram 的 watch(iqrMultiplier) 同口径）：
  // 否则用户调完敏感度，直方图的异常值集合变了而 QQ 图滞留旧值。
  watch(iqrMultiplier, () => loadQQPlot())
  // Row-level filter change: reload with the narrowed frame (same pattern
  // as useHistogram). loadQQPlot is a no-op when not enabled.
  watch(dataOnlyBin1, () => loadQQPlot())
  // 排除规则变化 → 重发（deep 同 useHistogram）；未启用时 loadQQPlot 自己早退
  watch(exclusions, () => loadQQPlot(), { deep: true })

  // Auto-load when the enabled state changes
  if (enabled) {
    watch(enabled, (val) => {
      if (val) {
        loadQQPlot()
      } else {
        qqResult.value = null
      }
    })
  }

  return { qqLoading, qqResult, qqError, loadQQPlot }
}
