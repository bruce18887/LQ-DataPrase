import { ref, watch, computed, type Ref } from 'vue'
import api from '../../../api'
import { useAsyncData } from '../../../composables/useAsyncData'
import { useCoalescedCall } from '../../../composables/useCoalescedCall'
import { useThemeStore } from '../../../stores/theme'
import { toRequestExclusions, type ExclusionRule } from '../exclusionRules'

export function useHistogram(
  getSelectedFileId: () => number | null,
  localSelectedParam: Ref<string>,
  ignoreNoLimit: Ref<boolean>,
  rangeType: Ref<string>,
  customLow: Ref<number | null>,
  customHigh: Ref<number | null>,
  iqrMultiplier: Ref<number> = ref(1.5),
  outlierHandling: Ref<'clip' | 'exclude' | 'off'> = ref('off'),
  ignoreNoTestValue: Ref<boolean> = ref(false),
  dataOnlyBin1: Ref<boolean> = ref(false),
  onlyFailTestItem: Ref<boolean> = ref(false),
  onlyLowCpk: Ref<boolean> = ref(false),
  /** 图表配置：KDE 曲线要不要算、算哪一条（见下方 showKde/kdeIncludeFail） */
  chartConfig: Ref<string[]> = ref([]),
  /** 请求级排除规则（Task 8）：变化即重发；后端把它并进行级掩码后再算统计 */
  exclusions: Ref<ExclusionRule[]> = ref([]),
  /** 「仅此项 Fail」SITE 口径：只改 SITE 表的分子分母，直方图/统计卡不变 */
  siteOnlyItemFail: Ref<boolean> = ref(false),
) {
  const histResult = ref<any>(null)
  const statCards = ref<{ label: string; value: string; color?: string }[]>([])
  const rangeTableData = ref<any[]>([])
  // 后端口径的「已排除 N 行」（排除后、其它筛选前的行数差）；面板底部展示
  const excludedRowCount = ref(0)
  const {
    loading: histLoading, error: histError, errorCode: histErrorCode, run,
  } = useAsyncData<any>({ silent: true })

  const themeStore = useThemeStore()
  const isDark = computed(() => themeStore.currentTheme === 'night')
  const clrs = computed<Record<string, string>>(() => {
    if (isDark.value) {
      // night：darkorange→紫（原红/橙近邻对在 deutan 下 ΔE 14.9 不可分）；gray 提亮以匹配深底
      return { green: '#14b8a6', orange: '#fcd34d', darkorange: '#a78bfa', red: '#fb7185', gray: '#e2e8f0' }
    }
    return { green: '#047857', orange: '#7c3aed', darkorange: '#a21caf', red: '#b91c1c', gray: '#475569' }
  })

  // 请求保序由 useAsyncData 内建守卫保证（过期 run() 返回 null 且不落地）
  // KDE 是切换测试项的单价大头（实测一条 ~32ms / 整个 histogram ~90ms），而图表
  // 只显示其中一条：「KDE含超限」勾选→全量那条，未勾→裁剪那条（无异常值时后端
  // 回退成全量那条）。所以把这两件事告诉后端，别每次都算两条。
  const showKde = computed(() => chartConfig.value.includes('kde'))
  const kdeIncludeFail = computed(() => chartConfig.value.includes('kde_full'))

  async function loadHistogramNow() {
    const fileId = getSelectedFileId()
    // 未真正发请求的分支也要清错误态，否则切文件/清空参数后旧横幅会一直挂着
    histError.value = null
    excludedRowCount.value = 0
    if (!fileId || !localSelectedParam.value) {
      // 切文件清参数的早退：旧文件的图表/统计卡/范围表滞留会误导（与
      // useQQPlot 早退清态同口径）。lastResults 一并清，否则 outlierHandling
      // 的重渲染 watch 会把旧数据写回卡片。
      // histErrorCode 也必须在这里清：排除规则被清空后直方图这一发走早退，
      // 旧的 `empty_exclusions` 机器码会让「排除后没有剩余数据」空态在规则
      // 已清空后继续挂着（只有下一次真请求 run() 才会重置它）。
      histErrorCode.value = null
      histResult.value = null
      statCards.value = []
      rangeTableData.value = []
      lastResults = null
      return
    }
    const result = await run((signal) => api.post('/analysis/histogram/', {
      file_id: fileId,
      params: [localSelectedParam.value],
      ignore_no_limit: ignoreNoLimit.value,
      range_type: rangeType.value,
      custom_low: rangeType.value === 'CL' ? customLow.value : null,
      custom_high: rangeType.value === 'CL' ? customHigh.value : null,
      iqr_multiplier: iqrMultiplier.value,
      ignore_no_test_value: ignoreNoTestValue.value,
      data_only_bin1: dataOnlyBin1.value,
      only_fail_test_item: onlyFailTestItem.value,
      only_low_cpk: onlyLowCpk.value,
      site_only_item_fail: siteOnlyItemFail.value,
      include_kde: showKde.value,
      kde_variant: showKde.value ? (kdeIncludeFail.value ? 'all' : 'filtered') : null,
      // 只发生成器认的白名单字段（`toRequestExclusions` 重建 + 拷贝，UI 侧状态不外泄）
      exclusions: toRequestExclusions(exclusions.value),
    }, { silent: true, signal }))
    if (result?.results) {
      // 排除后的行数差由后端回（前端不自己数）；缺字段按 0，旧后端也不会炸
      excludedRowCount.value = Number(result.excluded_row_count ?? 0)
      histogramUpdateView(result.results as Record<string, any>)
    }
  }

  let lastResults: Record<string, any> | null = null

  function histogramUpdateView(results: Record<string, any>) {
    lastResults = results
    const r = results[localSelectedParam.value]
    if (!r) return
    histResult.value = r
    // Only apply filtered statistics when outlier handling is actually enabled.
    const hasOutliers = r.outlier_info?.has_outliers === true
    const useFiltered = hasOutliers && outlierHandling.value !== 'off'
    const displayMean = useFiltered && r.filtered_mean != null ? r.filtered_mean : r.mean
    const displayStd = useFiltered && r.filtered_std != null ? r.filtered_std : r.std
    const displayMin = useFiltered && r.filtered_data_min != null ? r.filtered_data_min : r.data_min
    const displayMax = useFiltered && r.filtered_data_max != null ? r.filtered_data_max : r.data_max

    const rangeVal = displayMax != null && displayMin != null ? displayMax - displayMin : null
    // σ 区间统一来自后端：开异常值处理（useFiltered）时用 filtered_sigma*（与
    // filtered_mean/std 同源），否则用全量 sigma* —— 与图表标记线同一组值，
    // 不再在前端重算（此前卡片用裁剪值、图表线用全量值，同界面互相矛盾）
    const s3min = useFiltered && r.filtered_sigma3_min != null ? r.filtered_sigma3_min : r.sigma3_min
    const s3max = useFiltered && r.filtered_sigma3_max != null ? r.filtered_sigma3_max : r.sigma3_max
    const s6min = useFiltered && r.filtered_sigma6_min != null ? r.filtered_sigma6_min : r.sigma6_min
    const s6max = useFiltered && r.filtered_sigma6_max != null ? r.filtered_sigma6_max : r.sigma6_max
    // CL 模式下后端用 custom 限值重算了 CPK：与 RDL CPK 不同时并排显示
    // 修改前（CPK(RDL)）与修改后（CPK(Custom)）两张卡，否则维持单卡。
    const showCustomCpk =
      rangeType.value === 'CL' &&
      r.custom_cpk != null &&
      r.cpk != null &&
      r.custom_cpk !== r.cpk
    const cpkCards: { label: string; value: string; color?: string }[] = []
    if (showCustomCpk) {
      cpkCards.push(
        { label: 'CPK(RDL)', value: `${r.cpk.toFixed(4)} (${r.cpk_level})`, color: clrs.value[r.cpk_color] ?? undefined },
        { label: 'CPK(Custom)', value: `${r.custom_cpk.toFixed(4)} (${r.custom_cpk_level})`, color: clrs.value[r.custom_cpk_color] ?? undefined },
      )
    } else {
      // filtered CPK 也带评级标签（后端 filtered_cpk_level/color），与其他卡片格式一致
      cpkCards.push({ label: 'CPK', value: r.filtered_cpk != null ? `${r.filtered_cpk.toFixed(4)} (${r.filtered_cpk_level ?? 'filtered'})` : (r.cpk != null ? `${r.cpk.toFixed(4)} (${r.cpk_level})` : '-'), color: clrs.value[r.filtered_cpk_color ?? r.cpk_color] ?? undefined })
    }
    statCards.value = [
      { label: 'N', value: r.total_count?.toLocaleString() ?? '-' },
      { label: 'Mean', value: displayMean?.toFixed(4) ?? '-' },
      { label: 'Median', value: r.median?.toFixed(4) ?? '-' },
      { label: 'STD', value: displayStd?.toFixed(4) ?? '-' },
      { label: 'Min', value: displayMin?.toFixed(4) ?? '-' },
      { label: 'Max', value: displayMax?.toFixed(4) ?? '-' },
      { label: 'Range', value: rangeVal != null ? rangeVal.toFixed(4) : '-' },
      ...cpkCards,
      { label: '3σ', value: s3min != null && s3max != null ? `[${s3min.toFixed(4)}, ${s3max.toFixed(4)}]` : '-' },
      { label: '6σ', value: s6min != null && s6max != null ? `[${s6min.toFixed(4)}, ${s6max.toFixed(4)}]` : '-' },
    ]
    const s4min = useFiltered && r.filtered_sigma4_min != null ? r.filtered_sigma4_min : r.sigma4_min
    const s4max = useFiltered && r.filtered_sigma4_max != null ? r.filtered_sigma4_max : r.sigma4_max
    const unit = r.unit || ''
    const cutSuffix = useFiltered ? ' (cut)' : ''
    const rdlGap = r.upper_limit != null && r.lower_limit != null ? ((r.upper_limit - r.lower_limit) / 25).toFixed(5) : '-'
    const drGap = displayMax != null && displayMin != null ? ((displayMax - displayMin) / 25).toFixed(5) : '-'
    const s3Gap = s3min != null && s3max != null ? ((s3max - s3min) / 25).toFixed(5) : '-'
    const s4Gap = s4max != null && s4min != null ? ((s4max - s4min) / 25).toFixed(5) : '-'
    const s6Gap = s6min != null && s6max != null ? ((s6max - s6min) / 25).toFixed(5) : '-'
    const customGap = customLow.value != null && customHigh.value != null ? ((customHigh.value - customLow.value) / 25).toFixed(5) : '-'
    rangeTableData.value = [
      { label: 'RowDataLimit', low: r.lower_limit?.toFixed(5) ?? '-', high: r.upper_limit?.toFixed(5) ?? '-', gap: rdlGap, unit },
      { label: `Data Range${cutSuffix}`, low: displayMin?.toFixed(5) ?? '-', high: displayMax?.toFixed(5) ?? '-', gap: drGap, unit },
      { label: 'CustomLimit', low: customLow.value?.toFixed(5) ?? '-', high: customHigh.value?.toFixed(5) ?? '-', gap: customGap, unit },
      { label: `3 Sigma${cutSuffix}`, low: s3min?.toFixed(5) ?? '-', high: s3max?.toFixed(5) ?? '-', gap: s3Gap, unit },
      { label: `4 Sigma${cutSuffix}`, low: s4min?.toFixed(5) ?? '-', high: s4max?.toFixed(5) ?? '-', gap: s4Gap, unit },
      { label: `6 Sigma${cutSuffix}`, low: s6min?.toFixed(5) ?? '-', high: s6max?.toFixed(5) ?? '-', gap: s6Gap, unit },
    ]
  }

  // 连点「下一个」/连切参数时只发第一次与最后一次（策略与理由见 useCoalescedCall）。
  // 包在**这个函数**外面而不是 useAsyncData 里：上面那句 `histogramUpdateView` 是
  // 响应落地的唯一入口，合并到 run() 那一层会让补发那一趟的图表更新丢掉。
  const loadHistogram = useCoalescedCall(loadHistogramNow, 150)

  watch(isDark, () => {
    if (lastResults) histogramUpdateView(lastResults)
  })

  watch(localSelectedParam, () => loadHistogram())
  // 只 watch 这两个派生布尔（不是整个 chartConfig 数组）：其它图表配置项
  // （柱宽/重合度/标记线）都是纯前端渲染，改它们不该发请求——2026-09-05 审查
  // L1 就是删掉 watch(chartConfig)/watch(histResult) 那两条重复触发的。
  watch([showKde, kdeIncludeFail], () => loadHistogram())
  watch(ignoreNoLimit, () => loadHistogram())
  watch(ignoreNoTestValue, () => loadHistogram())
  watch(dataOnlyBin1, () => loadHistogram())
  watch(onlyFailTestItem, () => loadHistogram())
  watch(onlyLowCpk, () => loadHistogram())
  watch(rangeType, () => loadHistogram())
  watch([customLow, customHigh], () => { if (rangeType.value === 'CL') loadHistogram() })
  watch(iqrMultiplier, () => loadHistogram())
  watch(outlierHandling, () => { if (lastResults) histogramUpdateView(lastResults) })
  watch(getSelectedFileId, () => { if (getSelectedFileId() && localSelectedParam.value) loadHistogram() })
  // 排除规则：增删 chip 都要重算（deep 因为规则是对象数组，chip 的 lo/hi 可能原地改）
  watch(exclusions, () => loadHistogram(), { deep: true })
  watch(siteOnlyItemFail, () => loadHistogram())

  /** 当前测试项的 RDL 规格限（排除面板快速选择 fail 用）；未加载 = null。 */
  const paramLimits = computed(() => {
    const r = histResult.value
    if (!r) return null
    return { min: r.lower_limit ?? null, max: r.upper_limit ?? null }
  })

  return {
    histResult, statCards, rangeTableData, loadHistogram,
    histLoading, histError, histErrorCode, excludedRowCount, paramLimits,
  }
}
