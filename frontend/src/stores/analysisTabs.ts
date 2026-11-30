/**
 * 分析页「按 tab 独立」的状态袋（2026-09-05 设计）。
 *
 * 数据分析页的各 tab 各自选文件、各自筛数据：单文件分析选 A 文件、晶圆图选
 * B 文件、相关性对比选 C 文件、多文件分析选一组文件，彼此互不影响。因此状态不
 * 能再是一份全局 `selectedFileId` + 一组全局开关（旧结构下任一 tab 改选择，
 * 其余 tab 的数据源与参数列表会被静默换掉）。
 *
 * 每个 tab 一个 store，字段由同一个工厂产出 —— `reset()` 复用工厂重跑，初始值
 * 只有一处定义，不会与 reset 名单漂移（lessons R5：持久化选择在上下文切换时
 * 必须显式重置）。
 *
 * 控件归属按后端生效矩阵取严（docs/specs/2026-09-02-analysis-data-controls-design.md §2）：
 *  - 晶圆图不吃任何筛选（`wafer_map` 不读这些字段，`data_only_bin1` 还会把
 *    fail die 全抹掉），所以它的状态袋里根本没有开关字段；
 *  - 多文件图表不消费前端裁剪口径，故只有「敏感度」（低 CPK 判定阈值），
 *    没有 `outlierHandling`。
 */
import { defineStore } from 'pinia'
import { ref, watch, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import type { ExclusionRule } from '../pages/analysis/exclusionRules'

/** 异常值处理模式：`exclude` 是后端与图表保留的口径，UI 目前只暴露 clip/off */
export type OutlierMode = 'clip' | 'exclude' | 'off'

/** 状态袋工厂 + 与其字段永不分叉的 reset */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function useStateBag<T extends Record<string, Ref<any>>>(make: () => T) {
  const bag = make()
  function reset() {
    const fresh = make()
    for (const key of Object.keys(fresh) as (keyof T)[]) {
      bag[key].value = fresh[key].value
    }
  }
  return { bag, reset }
}

/** 数据筛选 5 开关 + 异常值处理 + 敏感度（单文件 / 相关性两 tab 同构） */
function createFilterState() {
  return {
    ignoreNoLimit: ref(false),
    // 两个筛选测试项（参数列表），一个筛选数据行（仅 Bin1）
    ignoreNoTestValue: ref(false),
    dataOnlyBin1: ref(false),
    onlyFailTestItem: ref(false),
    onlyLowCpk: ref(false),
    outlierHandling: ref<OutlierMode>('off'),
    iqrMultiplier: ref(1.5),
  }
}

/** 同上但不含 `outlierHandling`：多文件图表不消费前端裁剪口径 */
function createFilterStateWithoutOutlier() {
  const { outlierHandling, ...rest } = createFilterState()
  void outlierHandling
  return rest
}

/** 「选择 + 参数列表 + 请求态」——文件与参数列表都是每 tab 各一份 */
function createSingleState() {
  return {
    fileId: ref<number | null>(null),
    // 跨页预设（数据页「分析」与仪表板「测试项总览」行点击都会写它）：候选列表还没刷新到
    // 包含它之前，这个 id 是权威的。keep-alive 缓存的分析页 `onActivated` 才 `await loadFiles()`，
    // 写入当刻旧列表必然不含新文件 —— 没有这个标记，useTabFileParams 的回退分支会当场换成别的文件。
    // 它同时是那条 watcher 的第三个源：预设指向的就是已选文件时 fileId/列表都不动，缺了这个源
    // 那次跳转根本不会重跑；释放时若参数列表为空且没人负责加载它（在途请求、已排的防抖定时器
    // 都算负责人），才会补一发。
    presetFileId: ref<number | null>(null),
    params: ref<string[]>([]),
    selectedParam: ref(''),
    loading: ref(false),
    // 图表显示配置（仅单文件 tab 消费）。原 chartMode（数值/序列互斥）已由
    // SingleParamTab 的 showSerial/showQQPlot/showBoxPlot 勾选取代，序列图与
    // 直方图共存，故不再持久化模式。
    chartConfig: ref<string[]>(['limit', 's6', 'kde']),
    rangeType: ref('RDL'),
    barWidthPercent: ref(20),
    // 柱体重合 0-100（barGap 负值）：重合越高柱组越窄、柱宽上限越高
    barOverlapPercent: ref(5),
    customLow: ref<number | null>(null),
    customHigh: ref<number | null>(null),
    ...createFilterState(),
    // 排除规则与「仅失败测试项计数」标记只属于单文件 tab：其它 tab 的后端
    // 端点不消费这两项，放进它们的状态袋只会造出「看起来生效了」的假开关。
    exclusionRules: ref<ExclusionRule[]>([]),
    siteOnlyItemFail: ref(false),
  }
}

export const useSingleTabStore = defineStore('analysisTabSingle', () => {
  const { bag, reset } = useStateBag(createSingleState)
  return { ...bag, reset }
})

function createWaferState() {
  return {
    fileId: ref<number | null>(null),
    params: ref<string[]>([]),
    loading: ref(false),
    // 判定参数是可选的（默认「无」），留在面板本地；不进 store 就不会被
    // 误当成本 tab 的「当前参数」而参与自动回退首项
  }
}

export const useWaferTabStore = defineStore('analysisTabWafer', () => {
  const { bag, reset } = useStateBag(createWaferState)
  return { ...bag, reset }
})

function createCorrelationState() {
  return {
    fileId: ref<number | null>(null),
    params: ref<string[]>([]),
    loading: ref(false),
    // 相关系数方法（仅矩阵模式消费；后端 correlation_matrix 已支持三法，
    // UI 于 2026-09-06 参照原型补暴露）
    method: ref('pearson'),
    ...createFilterState(),
  }
}

export const useCorrelationTabStore = defineStore('analysisTabCorrelation', () => {
  const { bag, reset } = useStateBag(createCorrelationState)
  return { ...bag, reset }
})

/**
 * 多文件分析：文件是数组（最少 2 个），图例名与柱宽各自一套，
 * 与单文件 tab 的开关互不影响（2026-08-20 起就是独立字段，此处收进自己的 store）。
 */
function createMultiState() {
  return {
    fileIds: ref<number[]>([]),
    selectedParam: ref(''),
    fileNames: ref<Record<number, string>>({}),
    chartConfig: ref<string[]>(['limit']),
    barWidthPercent: ref(20),
    rangeType: ref('RDL'),
    showBoxPlot: ref(false),
    showKde: ref(false),
    // 加载态由 useMultiFile 自己拿（multi_lot 一条请求同时回列表与分布）
    ...createFilterStateWithoutOutlier(),
  }
}

export const useMultiTabStore = defineStore('analysisTabMulti', () => {
  const { bag, reset } = useStateBag(createMultiState)
  const route = useRoute()
  const router = useRouter()

  // 多选状态同步到 URL query（刷新/分享链接可恢复），300ms 防抖
  function syncToQuery() {
    if (syncTimer) clearTimeout(syncTimer)
    syncTimer = setTimeout(() => {
      // 防抖窗口内已路由跳转：把 mf_* 写进别的页面的 URL 是跨页污染
      if (route.name !== 'Analysis') return
      // mf_* 键必须先显式剔除再按现值回填：选择清到 <2 个时旧写法
      // `{...route.query, ...q}` 不含该键就不会删，URL 与 store 分叉，
      // 刷新后 initFromQuery 把已清空的选择复活（2026-09-05 审查 M3）
      const q = { ...route.query }
      delete q.mf_ids
      delete q.mf_param
      delete q.mf_range
      const fileIds = bag.fileIds.value
      const selectedParam = bag.selectedParam.value
      const rangeType = bag.rangeType.value
      if (fileIds.length >= 2) q.mf_ids = fileIds.join(',')
      if (selectedParam) q.mf_param = selectedParam
      if (rangeType && rangeType !== 'RDL') q.mf_range = rangeType
      router.replace({ query: q })
    }, 300)
  }

  let syncTimer: ReturnType<typeof setTimeout> | null = null
  watch([bag.fileIds, bag.selectedParam, bag.rangeType], syncToQuery)

  function initFromQuery() {
    const q = route.query
    if (q.mf_ids) {
      const ids = String(q.mf_ids).split(',').map(Number).filter((n) => !isNaN(n))
      if (ids.length >= 2) bag.fileIds.value = ids
    }
    if (q.mf_param) bag.selectedParam.value = String(q.mf_param)
    if (q.mf_range) bag.rangeType.value = String(q.mf_range)
  }

  return { ...bag, reset, initFromQuery, syncToQuery }
})

/** SPC：文件/参数选择与能力趋势、I-MR 图共用的请求筛选。 */
function createSpcState() {
  return {
    fileId: ref<number | null>(null),
    params: ref<string[]>([]),
    selectedParam: ref(''),
    loading: ref(false),
    bucketSize: ref(100),
    bin1Only: ref(false),
    exclusionRules: ref<ExclusionRule[]>([]),
  }
}

export const useSpcTabStore = defineStore('analysisTabSpc', () => {
  const { bag, reset } = useStateBag(createSpcState)
  return { ...bag, reset }
})
