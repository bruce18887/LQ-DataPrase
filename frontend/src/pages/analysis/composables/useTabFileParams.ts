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
  /**
   * 跨页预设（数据页「分析」写入）：候选列表刷新到包含它之前保持权威。
   * 只有单文件 tab 需要 —— 它的入口是跨页的 数据管理 → 分析。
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
  iqr_multiplier?: number
  /** 请求级排除规则：列表本身也按排除后的帧算，全排除时后端回 400 empty_exclusions */
  exclusions?: ExclusionRule[]
}

const DEBOUNCE_MS = 250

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

  // 请求序号：过期守卫不能只比 file_id——同一文件、不同筛选口径的并发响应
  // （250ms 防抖到期发 #1 后用户又改开关发 #2）逆序到达时旧口径列表会覆盖
  // 新口径（2026-09-05 审查 M1）。loading 用在途引用计数：先返回的一方
  // （含过期分支）不得熄灭仍在途方的加载态。
  let loadSeq = 0
  let inflight = 0

  async function loadParams() {
    const mySeq = ++loadSeq
    const fileId = ctx.fileId.value
    // 预设参数必须在清空前捕获：仪表板跳转会先把目标参数写进 store
    const preset = ctx.selectedParam?.value || ''
    if (!fileId) {
      ctx.params.value = []
      if (ctx.selectedParam) ctx.selectedParam.value = ''
      return
    }
    ctx.loading.value = true
    // 换文件后旧参数可能不存在于新文件，留着它发请求会 400/500；参数列表也
    // 必须同时清空，否则下拉会短暂提供旧文件的参数
    ctx.params.value = []
    // 先清预设再拉列表：不清的话，`useHistogram`/`useQQPlot` 等会拿着**上一个
    // 文件**的参数先打一次请求（实测 400 no_valid_params + 一个错误 toast），
    // 预设值已在上方记下，响应回来后按新列表重新选中
    if (ctx.selectedParam) ctx.selectedParam.value = ''
    inflight++
    try {
      const { data } = await api.post('/analysis/histogram/', {
        file_id: fileId,
        ...(filters ? filters() : {}),
      })
      // 过期响应守卫：换文件（file_id 变了）或同文件换了筛选口径（序号变了）
      // 的慢响应都不能用自己的列表覆盖当前选择
      if (mySeq !== loadSeq || data.file_id !== ctx.fileId.value) return
      const results = data.results as Record<string, unknown>
      ctx.params.value = Object.keys(results || {}).filter((p) => p && p.trim() !== '')
      if (ctx.selectedParam) {
        ctx.selectedParam.value = preset && ctx.params.value.includes(preset)
          ? preset
          : (ctx.params.value[0] ?? '')
      }
    } catch {
      // 错误 toast 由 axios 拦截器统一弹出
    } finally {
      inflight--
      ctx.loading.value = inflight > 0
    }
  }

  /** 开关变化 → 防抖重取列表（列表本身按开关收缩） */
  function scheduleRefresh() {
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      refreshTimer = null
      loadParams()
    }, DEBOUNCE_MS)
  }

  // 文件：优先跟随用户已选；失效或为空时先试本 tab 记忆的上次选择，记忆也失效才回退最新。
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
  function releasePreset() {
    presetSnapshot = null
    if (ctx.presetFileId) ctx.presetFileId.value = null
  }

  watch(
    [() => ctx.fileId.value, files],
    ([id, list]) => {
      const presetId = ctx.presetFileId?.value ?? null
      if (id !== null && id === presetId) {
        if (list.some((f) => f.id === id)) {
          releasePreset()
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
      if (id === null || !list.some((f) => f.id === id)) {
        const remembered = memoryKey ? recallFileId(memoryKey) : null
        ctx.fileId.value = pickFallbackFile(list, remembered)
      }
    },
    { immediate: true },
  )

  watch(() => ctx.fileId.value, () => {
    loadParams()
  }, { immediate: true })

  if (filters) {
    watch(filters, scheduleRefresh, { deep: true })
  }

  onScopeDispose(() => {
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = null
  })

  return { loadParams, scheduleRefresh }
}
