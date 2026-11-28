import { onScopeDispose, watch, type Ref } from 'vue'
import api from '../../../api'
import type { DataFile } from '../../../types'
import type { ExclusionRule } from '../exclusionRules'
import { recallFileId, pickFallbackFile } from './fileMemory'

/**
 * useTabFileParams —— 「一个 tab 选自己的文件、拉自己的参数列表」
 *
 * 参数列表来自 `POST /analysis/histogram/` 的不带 params 快路径（后端只回列名，
 * 不做直方图计算）。列表本身会随该 tab 的筛选开关收缩，所以开关变化要重取；
 * 一次连续勾选合并成一次请求（250ms 防抖），否则每勾一项都全文件重算一遍。
 *
 * 原 `AnalysisPage.onFileChange` 的四条守卫在这里逐 tab 复用：
 *  1. 过期响应守卫：并发时后到的旧文件响应不得覆盖新文件的列表；
 *  2. 参数自愈：预设参数（仪表板跳转写入）仍在新列表里就保留，否则回退首项；
 *  3. 空白列名过滤：某些解析器产出全 NaN 的未命名列，选中它必然 400；
 *  4. 文件被删/列表变更：选中项失效即重置，回落到列表首项。
 */

/** tab 侧需要读写的最小上下文（四个子 store 都满足） */
export interface TabFileCtx {
  fileId: Ref<number | null>
  params: Ref<string[]>
  loading: Ref<boolean>
  /** 晶圆图/相关性各自有参数选择，缺省则只维护列表 */
  selectedParam?: Ref<string>
}

/** 拉列表时携带的筛选载荷（键名 = 后端字段） */
export type TabFilterPayload = {
  ignore_no_limit?: boolean
  ignore_no_test_value?: boolean
  data_only_bin1?: boolean
  only_fail_test_item?: boolean
  only_low_cpk?: boolean
  iqr_multiplier?: number
  /** 请求级排除规则：列表本身也按排除后的帧算，全排除时后端回 400 empty_exclusions */
  exclusions?: ExclusionRule[]
}

const DEBOUNCE_MS = 250
const EMPTY_FILTERS: TabFilterPayload = {}

export function useTabFileParams(opts: {
  ctx: TabFileCtx
  files: Ref<DataFile[]>
  /** 该 tab 的开关现值；不传则按中性值请求（晶圆图：后端不读这些字段） */
  filters?: () => TabFilterPayload
  /** 文件选择记忆的 scope（single/wafer/correlation）；不传则不记忆，回退最新 */
  memoryKey?: string
}) {
  const { ctx, files, filters, memoryKey } = opts
  let refreshTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  // 序号隔离同一实例内的旧请求；disposed 再隔离共享 ctx 跨 scope 的旧实例。
  // loading 只跟随最新请求或尚未到期的 refresh，不再被历史在途请求拖住。
  let loadSeq = 0
  // 只记录已成功应用的快照；派发后、成功写入前仍可由同 key 的 pending 请求去重。
  let lastLoadKey: string | null = null
  let controller: AbortController | null = null
  let currentRequest: { key: string; pending: boolean } | null = null
  // 文件请求会先清空选择；筛选请求若取代它，仍需同文件的预设值来自愈。
  let pendingPreset: { fileId: number; value: string } | null = null
  // reset 的 null 边界被 memory 回填后，禁止旧 files 上的筛选重置再补发请求；
  // 只有用户改选其它文件，或文件列表真正换新后才解除。
  let invalidatedFileId: number | null = null

  /** 一次读取当前文件与筛选口径；同一个快照同时用于派发和去重。 */
  function requestSnapshot() {
    const fileId = ctx.fileId.value
    const filterPayload = filters ? filters() : EMPTY_FILTERS
    return { fileId, filterPayload, key: `${fileId}:${JSON.stringify(filterPayload)}` }
  }

  function clearRefreshTimer() {
    if (refreshTimer !== null) clearTimeout(refreshTimer)
    refreshTimer = null
  }

  function invalidatePendingRequest() {
    loadSeq++
    clearRefreshTimer()
    controller?.abort()
    controller = null
    currentRequest = null
    pendingPreset = null
    lastLoadKey = null
  }

  async function loadParams(mode: 'file' | 'filter' = 'file') {
    if (disposed) return
    const mySeq = ++loadSeq
    const { fileId, filterPayload, key } = requestSnapshot()
    controller?.abort()
    controller = null
    currentRequest = null

    // 文件切换的清空会触发 selectedParam watcher，必须先捕获仪表板写入的预设值。
    const preset = ctx.selectedParam?.value || ''
    if (!fileId) {
      pendingPreset = null
      lastLoadKey = key
      ctx.params.value = []
      if (ctx.selectedParam) ctx.selectedParam.value = ''
      ctx.loading.value = false
      return
    }
    if (mode === 'file') pendingPreset = { fileId, value: preset }

    const myController = new AbortController()
    controller = myController
    currentRequest = { key, pending: true }
    lastLoadKey = null
    ctx.loading.value = true
    if (mode === 'file') {
      // 换文件后旧参数可能不存在于新文件，留着它发请求会 400/500；参数列表也
      // 必须同时清空，否则下拉会短暂提供旧文件的参数。筛选刷新则保留原选择，
      // 响应后只在新列表确实不含原参数时回退首项。
      ctx.params.value = []
      if (ctx.selectedParam) ctx.selectedParam.value = ''
    }

    try {
      const { data } = await api.post('/analysis/histogram/', {
        file_id: fileId,
        ...filterPayload,
      }, { signal: myController.signal })
      // 同文件也可能已换成另一筛选口径；防抖期间先返回的旧请求必须连列表一起
      // 拒绝。B→A 回退不推进序号，因此原 A 请求仍能在当前 key 恢复后落地。
      if (disposed || mySeq !== loadSeq) return
      const current = requestSnapshot()
      if (data.file_id !== current.fileId || key !== current.key) return

      const results = data.results as Record<string, unknown>
      ctx.params.value = Object.keys(results || {}).filter((p) => p && p.trim() !== '')
      if (ctx.selectedParam) {
        const selected = mode === 'file' ? preset : ctx.selectedParam.value
        const remembered = pendingPreset?.fileId === fileId ? pendingPreset.value : ''
        ctx.selectedParam.value = selected && ctx.params.value.includes(selected)
          ? selected
          : remembered && ctx.params.value.includes(remembered)
            ? remembered
            : (ctx.params.value[0] ?? '')
      }
      if (pendingPreset?.fileId === fileId) pendingPreset = null
      lastLoadKey = key
    } catch {
      // 错误 toast 由 axios 拦截器统一弹出；取消同样由拦截器静音。
    } finally {
      if (!disposed && mySeq === loadSeq) {
        currentRequest = null
        controller = null
        // F0 在 F1 debounce 到期前返回时，列表仍有一段 pending refresh。
        ctx.loading.value = refreshTimer !== null
      }
    }
  }

  /** 开关变化 → 防抖重取列表（列表本身按开关收缩） */
  function scheduleRefresh() {
    if (disposed) return
    clearRefreshTimer()
    const snapshot = requestSnapshot()
    if (!snapshot.fileId) {
      ctx.loading.value = false
      return
    }
    if (snapshot.fileId === invalidatedFileId) {
      ctx.loading.value = false
      return
    }
    // 文件 watcher 可能刚派发了当前口径；随后程序化清规则触发的 deep watch
    // 不能再排一次相同请求。已成功应用或仍在途的同 key 请求都可去重；B→A
    // 回退若没有可落地的原 A（已过期或从未派发），必须重新排请求。
    const pendingSameKey = currentRequest?.key === snapshot.key && currentRequest.pending
    if (snapshot.key === lastLoadKey || pendingSameKey) {
      ctx.loading.value = pendingSameKey
      return
    }
    refreshTimer = setTimeout(() => {
      refreshTimer = null
      if (!disposed) void loadParams('filter')
    }, DEBOUNCE_MS)
    ctx.loading.value = true
  }

  // reset 会先把 fileId 置 null；默认 pre watcher 随后可能用旧 files/memory 填回原 id，
  // 让 fileId watcher 看到前后值相同而跳过。必须在 null 的同步边界先失效旧请求，
  // 且不能为了 abort 额外补发一次旧文件请求。
  watch(() => ctx.fileId.value, (id, previousId) => {
    if (id !== null) {
      if (invalidatedFileId !== null && id !== invalidatedFileId) invalidatedFileId = null
      return
    }
    if (previousId !== null) invalidatedFileId = previousId
    invalidatePendingRequest()
    ctx.params.value = []
    if (ctx.selectedParam) ctx.selectedParam.value = ''
    ctx.loading.value = false
  }, { flush: 'sync' })

  // 文件：优先跟随用户已选；失效或为空时先试本 tab 记忆的上次选择，记忆也失效才回退最新。
  // 记忆只在用户交互时写（AnalysisFilePicker @change），此处的自动回退不落盘。
  watch(
    [() => ctx.fileId.value, files],
    ([id, list], [, oldList]) => {
      if (list !== oldList && invalidatedFileId !== null) {
        const blockedId = invalidatedFileId
        invalidatedFileId = null
        // 新列表仍明确包含同一文件时才恢复请求；否则交给下方失效回退，
        // 由 fileId watcher 只派发一次新文件请求。
        if (id === blockedId && list.some((file) => file.id === id)) {
          loadParams('file')
          return
        }
      }
      if (!list.length) {
        if (id !== null) ctx.fileId.value = null
        return
      }
      if (id === null || !list.some((f) => f.id === id)) {
        const remembered = memoryKey ? recallFileId(memoryKey) : null
        ctx.fileId.value = pickFallbackFile(list, remembered)
      }
    },
    { immediate: true },
  )

  watch(() => ctx.fileId.value, () => {
    // 立即请求已携带最新筛选快照，取代尚未执行的防抖请求。
    clearRefreshTimer()
    loadParams('file')
  }, { immediate: true })

  if (filters) {
    watch(filters, scheduleRefresh, { deep: true })
  }

  onScopeDispose(() => {
    const preset = pendingPreset
    disposed = true
    invalidatePendingRequest()
    // 文件列表刷新会卸载/重建组件；同文件且尚未消费的仪表板预设写回共享 ctx，
    // 让新 scope 继续自愈，而不是退化成首项。reset 的同步 null 边界已清掉 preset，
    // 且这里不覆盖用户/新 scope 已写入的选择，因此不会跨账号复活旧参数。
    if (preset && ctx.selectedParam && !ctx.selectedParam.value && ctx.fileId.value === preset.fileId) {
      ctx.selectedParam.value = preset.value
    }
  })

  return { loadParams, scheduleRefresh }
}
