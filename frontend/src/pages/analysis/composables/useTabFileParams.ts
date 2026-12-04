import { onScopeDispose, ref, watch, type Ref } from 'vue'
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
  /**
   * 跨页预设（数据页「分析」与仪表板「测试项总览」行点击写入）：候选列表刷新到
   * 包含它之前保持权威，同 id 的预设也靠它把参数列表补回来。
   * 只有单文件 tab 需要 —— 它的两个入口都是跨页的（数据管理 → 分析、仪表板 → 分析）。
   */
  presetFileId?: Ref<number | null>
}

/** 拉列表时携带的筛选载荷（键名 = 后端字段） */
export type TabFilterPayload = {
  ignore_no_limit?: boolean
  ignore_no_test_value?: boolean
  data_only_bin1?: boolean
  only_fail_test_item?: boolean
  only_low_cpk?: boolean
  /** 低 CPK 判定口径：true=剔除异常值后的 CPK（异常值处理=裁剪） */
  cpk_filtered?: boolean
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
  // 同 tick 的 1→null→1 会被 pre watcher 合并；保留同步 null 边界，供加载 watcher 识别。
  const fileGeneration = ref(0)

  // 序号隔离同一实例内的旧请求；disposed 再隔离共享 ctx 跨 scope 的旧实例。
  // loading 只跟随最新请求或尚未到期的 refresh，不再被历史在途请求拖住。
  let loadSeq = 0
  // 只记录已成功应用的快照；派发后、成功写入前仍可由同 key 的 pending 请求去重。
  let lastLoadKey: string | null = null
  let controller: AbortController | null = null
  let currentRequest: { key: string; pending: boolean } | null = null
  // 文件请求会先清空选择；筛选请求若取代它，仍需同文件的预设值来自愈。
  let pendingPreset: { fileId: number; value: string } | null = null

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
      // 只有当前请求失败才清空旧候选；过期请求/已销毁 scope 不得清掉新列表。
      // pendingPreset 保留，供同文件重试时继续自愈。
      const current = requestSnapshot()
      if (!disposed && mySeq === loadSeq && fileId === current.fileId && key === current.key) {
        ctx.params.value = []
        if (ctx.selectedParam) ctx.selectedParam.value = ''
      }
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

  // reset 会先把 fileId 置 null；必须在 null 的同步边界先失效旧请求，且不能为了
  // abort 额外补发一次旧文件请求。推进代际让同 tick 回到原 id 的加载 watcher 仍能触发；
  // 是否回退由下方 pre watcher 依据 oldId/oldList 判断。
  watch(() => ctx.fileId.value, (id) => {
    if (id !== null) return
    fileGeneration.value++
    invalidatePendingRequest()
    ctx.params.value = []
    if (ctx.selectedParam) ctx.selectedParam.value = ''
    ctx.loading.value = false
  }, { flush: 'sync' })

  // 文件：优先跟随用户已选；失效或为空时先试本 tab 记忆的上次选择，记忆也失效才回退最新。
  // 同列表上的显式 null（reset/取消选择）必须保持为空；只有初始挂载或新列表引用到达才自动选。
  // 记忆只在用户交互时写（AnalysisFilePicker @change），此处的自动回退不落盘。
  //
  // 预设权威窗口（2026-11-29 审查 Important #1）：数据页点「分析」时先写 `presetFileId`
  // 再写 `fileId`，紧接着 `router.push('/analysis')`。分析页被 `keep-alive` 缓存时，
  // `onActivated` 才 `await loadFiles()`，写入这拍的 `files` 还是**旧快照**、必然不含
  // 刚上传的文件 —— 直接走回退分支就会把用户点的文件静默换成记忆/最新文件。
  // 因此：列表里仍没有该 id 时，先记下这一刻的快照（引用比较）；只要 files 还是同一份
  // 快照就不动作，等刷新后的新列表再判：
  //   · 新列表包含该 id → 预设完成使命，清标记，保留选择；
  //   · 新列表仍不含 → 它确实不在候选面（被删/不可分析），清标记并走常规回退。
  // 用户改选到别的 id 时预设同样作废。不用定时器：权威窗口以列表引用变化为界。
  let presetSnapshot: DataFile[] | null = null
  // 加载 watcher 上一次真正跑过的 (fileId, 代际)。它在下方注册、且注册在本 watcher **之后**，
  // 所以「token 与当前不同」等价于「这一拍的 id/代际变化还会让加载 watcher 再派发一发」。
  let loadWatchToken: { id: number | null; gen: number } | null = null
  function releasePreset() {
    presetSnapshot = null
    if (ctx.presetFileId) ctx.presetFileId.value = null
  }

  /** 释放预设后，参数列表是否仍会被别人填上（没人负责时同 id 预设必须自己补一次）。 */
  function paramsWillBeLoaded() {
    const token = loadWatchToken
    if (!token || token.id !== ctx.fileId.value || token.gen !== fileGeneration.value) return true
    // 防抖定时器从 `scheduleRefresh` 排定那一刻起就认领了下一发（到期即以当时的口径
    // 派发 filter 请求），而它不在 `currentRequest` 里：只看同 key 会漏判 —— 在途那发
    // 是旧口径时，释放分支抢一发、定时器再一发，同口径就重复 POST 了。
    if (refreshTimer !== null) return true
    const snapshot = requestSnapshot()
    return currentRequest?.key === snapshot.key && currentRequest.pending
  }

  watch(
    // 预设本身是第三个源：仪表板/数据页写 `presetFileId` 时 fileId 常常**就是**当前已选
    // 文件（同 id 预设），两个旧源都不动 → 不加这个源，本 watcher 根本不会为这次跳转重跑，
    // 预设会一直挂着（并以后误拦同 id 的校验），参数列表也没人重取。
    [() => ctx.fileId.value, files, () => ctx.presetFileId?.value ?? null],
    ([id, list], [oldId, oldList]) => {
      const presetId = ctx.presetFileId?.value ?? null
      if (id !== null && id === presetId) {
        if (list.some((f) => f.id === id)) {
          // 同 id 预设释放：id 没变 ⇒ `[fileId, fileGeneration]` 那条不会派发列表请求，
          // 上一次拉空/拉失败的列表就永远空着（F4）。只在「列表是空的、且确实没有别的
          // 请求会来填它」时补一发 —— 用 oldId/oldPreset 判「是不是同文件预设」都不成立：
          // 预设写入当拍 oldPreset 必然 ≠ presetId，而 id 变化的那一拍 oldId === id 又不成立。
          const reloadParams = ctx.params.value.length === 0 && !paramsWillBeLoaded()
          releasePreset()
          if (reloadParams) void loadParams('file')
          return
        }
        if (presetSnapshot === null) {
          presetSnapshot = list
          return
        }
        if (presetSnapshot === list) return
        // 列表已换成刷新后的新一份，仍不含预设 → 释放权威，落到下方常规回退
        releasePreset()
      } else if (presetId !== null) {
        // 用户已改选/清空到别的文件，预设作废，避免它以后误拦同 id 的校验
        releasePreset()
      }
      if (!list.length) {
        if (id !== null) ctx.fileId.value = null
        return
      }
      const explicitNullOnSameList = id === null && oldId !== undefined && list === oldList
      if (!explicitNullOnSameList && (id === null || !list.some((f) => f.id === id))) {
        const remembered = memoryKey ? recallFileId(memoryKey) : null
        ctx.fileId.value = pickFallbackFile(list, remembered)
      }
    },
    { immediate: true },
  )

  watch([() => ctx.fileId.value, fileGeneration], () => {
    loadWatchToken = { id: ctx.fileId.value, gen: fileGeneration.value }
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
