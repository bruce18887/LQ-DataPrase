import { computed, onScopeDispose, watch, type Ref } from 'vue'
import { storeToRefs } from 'pinia'
import { analysisApi } from '../../../api/analysis'
import { useAsyncData } from '../../../composables/useAsyncData'
import { useCoalescedCall } from '../../../composables/useCoalescedCall'
import { useSpcTabStore } from '../../../stores/analysisTabs'
import type { DataFile, SpcCapabilityResponse, SpcImrResponse } from '../../../types'
import { toRequestExclusions } from '../exclusionRules'
import { buildSpcCapabilityRequest, buildSpcImrRequest } from '../spc/spcModel'
import { useTabFileParams } from './useTabFileParams'

export function useSpc(files: Ref<DataFile[]>) {
  const store = useSpcTabStore()
  const {
    fileId, params, selectedParam, loading,
    bucketSize, bin1Only, exclusionRules,
  } = storeToRefs(store)

  // 排除规则绑定文件；换文件后的同步参数列表请求必须先看到空规则。
  watch(fileId, () => {
    if (exclusionRules.value.length > 0) exclusionRules.value = []
  }, { flush: 'sync' })

  useTabFileParams({
    ctx: { fileId, params, loading, selectedParam },
    files,
    memoryKey: 'spc',
    filters: () => ({
      ignore_no_limit: true,
      data_only_bin1: bin1Only.value,
      exclusions: toRequestExclusions(exclusionRules.value),
    }),
  })

  const capability = useAsyncData<SpcCapabilityResponse>({ silent: true })
  const imr = useAsyncData<SpcImrResponse>({ silent: true })

  const paramLimits = computed(() => {
    const meta = capability.data.value?.meta
    return meta ? { min: meta.lsl, max: meta.usl } : null
  })

  async function loadCapability() {
    const selectedFileId = fileId.value
    const param = selectedParam.value
    if (!selectedFileId || !param) return
    await capability.run((signal) => analysisApi.postSpcCapability(
      buildSpcCapabilityRequest({
        fileId: selectedFileId,
        param,
        bucketSize: bucketSize.value,
        bin1Only: bin1Only.value,
        exclusions: toRequestExclusions(exclusionRules.value),
      }),
      { signal, silent: true },
    ))
  }

  async function loadImr() {
    const selectedFileId = fileId.value
    const param = selectedParam.value
    if (!selectedFileId || !param) return
    await imr.run((signal) => analysisApi.postSpcImr(
      buildSpcImrRequest({
        fileId: selectedFileId,
        param,
        bin1Only: bin1Only.value,
        exclusions: toRequestExclusions(exclusionRules.value),
      }),
      { signal, silent: true },
    ))
  }

  let disposed = false
  onScopeDispose(() => {
    disposed = true
    // 与 reload 的失效手段一致：abort 当前请求并推进 useAsyncData 序号，
    // 已派发的 capability/I-MR 不能只靠 trailing 守卫留在后端继续计算。
    void capability.run(() => Promise.resolve(null))
    void imr.run(() => Promise.resolve(null))
  })

  const dispatchReload = useCoalescedCall(async () => {
    if (disposed) return
    await Promise.all([loadCapability(), loadImr()])
  }, 150)

  // 失效必须发生在合并器外：窗口内的每次 watched change / 手动 reload 都立即
  // abort 并推进序号，只有真正的网络派发才做首尾合并。
  function reload() {
    // run 的结果写入在 await 后；leading 请求会推进序号，让失效结果无法落地。
    // 因此先同步清空旧结果，再让 run(null) 负责 abort、清错误与使旧响应过期。
    capability.data.value = null
    imr.data.value = null
    void capability.run(() => Promise.resolve(null))
    void imr.run(() => Promise.resolve(null))
    dispatchReload()
  }

  watch(
    [fileId, selectedParam, bucketSize, bin1Only, exclusionRules],
    reload,
    { deep: true },
  )

  return {
    fileId, params, selectedParam, loading,
    bucketSize, bin1Only, exclusionRules,
    capability,
    imr,
    reload,
    paramLimits,
    excludedCount: computed(() => capability.data.value?.excluded_row_count ?? 0),
  }
}
