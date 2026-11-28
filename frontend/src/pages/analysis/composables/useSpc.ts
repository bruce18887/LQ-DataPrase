import { computed, watch, type Ref } from 'vue'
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
    capability.data.value = null
    const selectedFileId = fileId.value
    const param = selectedParam.value
    if (!selectedFileId || !param) {
      // 复用 run() 中止并作废上一发；否则旧请求仍可能在清空后回写旧文件数据。
      await capability.run(() => Promise.resolve(null))
      return
    }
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
    imr.data.value = null
    const selectedFileId = fileId.value
    const param = selectedParam.value
    if (!selectedFileId || !param) {
      await imr.run(() => Promise.resolve(null))
      return
    }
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

  const reload = useCoalescedCall(async () => {
    await Promise.all([loadCapability(), loadImr()])
  }, 150)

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
