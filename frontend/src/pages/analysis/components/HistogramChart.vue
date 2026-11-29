<template>
  <div class="histogram-chart-wrapper">
    <div ref="chartRef" class="chart-container" />
    <div
      v-if="degradedText"
      class="degraded-hint"
      data-degraded-hint
    >
      {{ degradedText }}
    </div>
    <OutlierHintBar
      :mode="outlierHandling || 'off'"
      :outlier-info="result?.outlier_info ?? null"
    />
    <ChartContextMenu
      :menu="brush.menu"
      @create="brush.createAndClose"
      @exclude="excludeAndClose"
      @view-data="viewDataAndClose"
      @clear="brush.clearSelection"
      @close="brush.closeMenu"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import { chartFontSize } from '../../../theme/typography'
import { useChart } from '../../../composables/useChart'
import { useEChartsTheme } from '../../../utils/echarts-theme'
import { clampBarValue, formatPercent, formatAxisValue, getBarGroupPad, getMaxBarWidthPercent, getSiteColors8, buildChartToolbox } from '../../../utils/chart-bar'
import { activeBinIndices } from '../composables/histogramBins'
import { histogramDegradedHint } from '../histogramDegraded'
import { useChartBrushSelect, type ChartSelection } from '../composables/useChartBrushSelect'
import OutlierHintBar from './OutlierHintBar.vue'
import ChartContextMenu from './ChartContextMenu.vue'

const props = withDefaults(defineProps<{
  result: any
  chartConfig: string[]
  rangeType: string
  barWidthPercent: number
  /** 柱体重合度 0-100（barGap 负值）：重合越高柱组越窄、柱宽上限越高 */
  barOverlapPercent?: number
  selectedParam: string
  outlierHandling?: 'clip' | 'exclude' | 'off'
  /** 框选子集（spec §5.3）：默认关，仅单参数直方图面板开启 */
  enableSelection?: boolean
  /** inside dataZoom（滚轮缩放/拖拽平移）：默认关，仅子集面板开启；
   *  主图传 enable-selection 时拖拽是框选，开缩放会冲突，故两处互斥使用 */
  enableDataZoom?: boolean
}>(), {
  barOverlapPercent: 5,
  enableSelection: false,
  enableDataZoom: false,
})

const { colors, isDark } = useEChartsTheme()

// KDE 内存降级提示：后端每个参数结果恒带 `degraded: string[]`（空数组 = 无降级），
// 非空时曲线被省掉但其余统计量照旧 —— 文案与判据在 histogramDegraded.ts。
const degradedText = computed(() => histogramDegradedHint(props.result?.degraded ?? []))

const emit = defineEmits<{
  'create-subset': [sel: ChartSelection]
  'exclude-selection': [sel: ChartSelection]
  'view-data': [sel: ChartSelection]
}>()

/**
 * 柱数据 [x, 渲染值, 真实值, 计数]：非零小百分比（如 0.002%）钳制到最小
 * 可见柱高（clampBarValue），真实值存 data[2] 供 tooltip/标签显示，data[3]
 * 为可选计数（bin_counts，仅 数据分布/All Site 系列传入，与百分比同源）。
 */
function buildBarData(
  activeIndices: number[],
  binCenters: number[],
  values: number[],
  counts?: number[],
): number[][] {
  return activeIndices.map((i: number) => {
    const v = values[i] ?? 0
    return [binCenters[i], clampBarValue(v), v, counts?.[i] ?? 0]
  })
}

function buildOption() {
  const r = props.result
  if (!r) return {}
  const tc = colors.value.textColor
  // 轴/曲线辅助色（2026-08-26 夜晚可视度修复）：light 保持直方图基准常量，
  // night 用 Material 300 级提亮——#1E88E5/#7B1FA2 等 500/700 级在深底对比度不足
  const AXIS = isDark.value
    ? { left: '#64B5F6', allsite: '#90CAF9', normal: '#FFA726', kde: '#BA68C8' }
    : { left: '#1E88E5', allsite: '#42A5F5', normal: '#F57F17', kde: '#7B1FA2' }
  // σ 标记线：light 原常量；night 提亮（标签跟随线色，深蓝/深青在深底不可读）
  const s3c = isDark.value ? '#64B5F6' : '#1565C0'
  const s4c = isDark.value ? '#4DD0E1' : '#00838F'
  const s6c = isDark.value ? '#FFB74D' : '#E65100'
  const binCenters: number[] = r.bin_centers || []
  if (binCenters.length === 0) return {}

  const siteHists = r.site_histograms
  const siteKeys = siteHists ? Object.keys(siteHists) : []
  const hasSiteData = siteKeys.length >= 1
  const outlierInfo = r.outlier_info
  const handlingMode = props.outlierHandling || 'off'
  // 轴 min/max 向两端扩展多系列 bar 分组偏移量（getBarGroupPad）：8 个 Site 系列 +
  // All Site 在同一 value 轴上分组错位，最右系列（AllSite）最右 bin 柱体（x=
  // bin_centers[-1]）与最左系列（SITE1）underflow 柱体（x=bin_centers[0]）会被挤出
  // 绘图区整根裁剪（回归：edge-clip，tooltip 有值但柱体/label 消失）。扩展仅两端
  // 多出空边距，bar 宽度语义、markLine 与 outlier clip 过滤均不受影响。
  const binGap = binCenters.length >= 2 ? binCenters[1] - binCenters[0] : 0
  const seriesCount = hasSiteData ? siteKeys.length + 1 : 1
  // 柱宽上限：N 系列柱组总宽必须 ≤ bin 宽，否则柱组横跨 bin 边界、
  // 贴限 bin（右边界=USL）的 pass 柱会被画到 USL 右侧（回归：limit-line-cross）。
  // 重合度越高（barGap 负值）柱组越窄，柱宽上限越高。
  const effectiveBarWidth = Math.min(props.barWidthPercent, getMaxBarWidthPercent(seriesCount, props.barOverlapPercent))
  const axisPad = getBarGroupPad(seriesCount, binGap, effectiveBarWidth)
  // 轴两端恒用**全量** binCenters（不是下面 activeIndices 的子集）：clip 只藏柱体、
  // 不缩轴，否则 RDL 档一勾裁剪就会把 Limit 线挤出可视区
  // （可执行形式：e2e/analysis/outlier-handling.spec.ts:245）。
  const xAxisMin = binCenters[0] - axisPad
  const xAxisMax = binCenters[binCenters.length - 1] + axisPad

  // 统计口径启用：clip 与 exclude 都切到后端 filtered 统计（与统计卡 useHistogram
  // 的 useFiltered 同判断）——此前只认 clip，exclude 下卡片用 filtered 而 σ 线/
  // 正态曲线用全量，同界面口径矛盾
  const useFilteredStats = handlingMode !== 'off' && outlierInfo?.has_outliers
  // 柱体显隐口径与 3D 图同源（composables/histogramBins.ts）。useFilteredStats 留在
  // 这里：它管的是 σ 线/正态曲线取全量还是 filtered，不是柱体显隐，别一起搬走。
  const activeIndices = activeBinIndices({
    binCenters,
    handlingMode,
    outlierInfo,
    rangeType: props.rangeType,
    lowerLimit: r.lower_limit,
    upperLimit: r.upper_limit,
  })

  const series: any[] = []
  const showNormal = props.chartConfig.includes('normal')
  // 正态曲线数据统一来自后端 result（normal_curve / filtered_normal_curve，
  // 公式单一来源在后端），与 KDE/标记线同源原则一致——前端不再本地实现高斯公式
  const normalCurve = useFilteredStats && r.filtered_normal_curve != null ? r.filtered_normal_curve : r.normal_curve
  const hasNormal = showNormal && Array.isArray(normalCurve) && normalCurve.length > 1
  // KDE curve data source: 「KDE含超限」开关全局生效、与异常值模式解耦——
  // on → full-data curve (out-of-spec values surface as their own bump);
  // off → IQR-filtered curve (main peak faithful); 无异常值时
  // filtered_kde_curve 为 None → 回退全量曲线。
  const includeFailKde = props.chartConfig.includes('kde_full')
  const kdeCurve = includeFailKde || r.filtered_kde_curve == null ? r.kde_curve : r.filtered_kde_curve
  const hasKde = props.chartConfig.includes('kde') && Array.isArray(kdeCurve) && kdeCurve.length > 1
  // Density axes are independent: KDE gets its own purple axis on the far
  // left, the normal curve keeps the original orange axis on the right.
  // Base axes are the percent axis plus the optional All Site axis; axis
  // indexes are assigned in build order (KDE first) so each series binds
  // to its own axis and each axis only exists while its toggle is on.
  const baseAxisCount = 1 + (hasSiteData ? 1 : 0)
  const kdeAxisIdx = hasKde ? baseAxisCount : -1
  const normalAxisIdx = hasNormal ? baseAxisCount + (hasKde ? 1 : 0) : -1

  if (hasSiteData) {
    const sites = siteKeys.sort((a, b) => Number(a) - Number(b))
    for (let idx = 0; idx < sites.length; idx++) {
      const site = sites[idx]
      const hists: number[] = siteHists[site] || []
      series.push({
        name: `Site${site}`, type: 'bar',
        data: buildBarData(activeIndices, binCenters, hists),
        itemStyle: { color: getSiteColors8(isDark.value)[idx % 8] },
        barWidth: `${effectiveBarWidth}%`,
        barGap: `${-props.barOverlapPercent}%`,
      })
    }
    series.push({
      name: 'All Site', type: 'bar', yAxisIndex: 1,
      data: buildBarData(activeIndices, binCenters, r.bin_percentages || [], r.bin_counts),
      itemStyle: { color: '#90CAF9', opacity: 0.5 }, barWidth: `${effectiveBarWidth}%`, barGap: `${-props.barOverlapPercent}%`,
      // 柱顶百分比标签：night 必须白字——柱面是 50% 半透明 #90CAF9 叠在深底
      // ≈ 中蓝 rgb(83,117,155)，深蓝 #1565C0 贴中蓝面对比度≈1.3:1（8/26 用户反馈）
      label: { show: true, position: 'top', formatter: (p: any) => { const real = p.data[2] ?? p.data[1]; return real > 0 ? `${formatPercent(real)}%` : '' }, fontSize: chartFontSize.micro, color: isDark.value ? '#ffffff' : '#1565C0', fontWeight: 'bold' },
    })
  } else {
    series.push({
      name: '数据分布', type: 'bar',
      data: buildBarData(activeIndices, binCenters, r.bin_percentages || [], r.bin_counts),
      itemStyle: { color: isDark.value ? '#42A5F5' : '#1E88E5' }, barWidth: `${effectiveBarWidth}%`,
    })
  }

  // 规格限/自定义限/σ 线按颜色组拆成独立系列——图例 marker 取 itemStyle.color
  //（不取 lineStyle.color），旧实现单系列无 itemStyle 时图例落主题色板，与
  // 实际线色（红/灰/蓝/青/橙）不对应（2026-08-20 修复）
  const mkGroups: { name: string; color: string; items: any[] }[] = []
  // 规格限/自定义限线色：红-绿对在红绿色盲下不可分（deutan ΔE 14.6），
  // 改为 红-灰（LSL/USL=红 语义不变，CL=灰 表示"次级/自定义"）
  const limitColor = isDark.value ? '#ef5350' : '#C62828'
  const clColor = isDark.value ? '#9ca3af' : '#757575'
  const showLimit = props.chartConfig.includes('limit')
  if (showLimit && r.lower_limit != null && r.upper_limit != null) {
    mkGroups.push({
      name: '规格限', color: limitColor, items: [
        { xAxis: r.lower_limit, lineStyle: { color: limitColor, width: 3, type: 'dashed' }, label: { show: true, formatter: 'LSL', position: 'end' } },
        { xAxis: r.upper_limit, lineStyle: { color: limitColor, width: 3, type: 'dashed' }, label: { show: true, formatter: 'USL', position: 'end' } },
      ],
    })
  }
  // CL 模式：画出用户自定义规格限线（数据来自后端 result，与 LSL/USL 一致）
  if (props.rangeType === 'CL' && r.custom_low != null && r.custom_high != null) {
    mkGroups.push({
      name: '自定义限', color: clColor, items: [
        { xAxis: r.custom_low, lineStyle: { color: clColor, width: 2, type: 'dashed' }, label: { show: true, formatter: 'CL Low', position: 'insideEndTop' } },
        { xAxis: r.custom_high, lineStyle: { color: clColor, width: 2, type: 'dashed' }, label: { show: true, formatter: 'CL High', position: 'insideEndTop' } },
      ],
    })
  }
  // σ 标记线与统计卡同一口径：裁剪时用后端 filtered_sigma*（与 filtered_mean/
  // std 同源），否则用全量 sigma*。此前卡片用裁剪值、线用全量值，界面矛盾
  const s3Min = useFilteredStats && r.filtered_sigma3_min != null ? r.filtered_sigma3_min : r.sigma3_min
  const s3Max = useFilteredStats && r.filtered_sigma3_max != null ? r.filtered_sigma3_max : r.sigma3_max
  const s4Min = useFilteredStats && r.filtered_sigma4_min != null ? r.filtered_sigma4_min : r.sigma4_min
  const s4Max = useFilteredStats && r.filtered_sigma4_max != null ? r.filtered_sigma4_max : r.sigma4_max
  const s6Min = useFilteredStats && r.filtered_sigma6_min != null ? r.filtered_sigma6_min : r.sigma6_min
  const s6Max = useFilteredStats && r.filtered_sigma6_max != null ? r.filtered_sigma6_max : r.sigma6_max
  if (props.chartConfig.includes('s3') && s3Min != null && s3Max != null) {
    mkGroups.push({
      name: '3σ线', color: s3c, items: [
        { xAxis: s3Min, lineStyle: { color: s3c, width: 3, type: 'dotted' }, label: { show: true, formatter: '3σ下限', position: 'insideEndTop' } },
        { xAxis: s3Max, lineStyle: { color: s3c, width: 3, type: 'dotted' }, label: { show: true, formatter: '3σ上限', position: 'insideEndTop' } },
      ],
    })
  }
  if (props.chartConfig.includes('s4') && s4Min != null && s4Max != null) {
    mkGroups.push({
      name: '4σ线', color: s4c, items: [
        { xAxis: s4Min, lineStyle: { color: s4c, width: 3, type: 'dotted' }, label: { show: true, formatter: '4σ下限', position: 'insideEndTop' } },
        { xAxis: s4Max, lineStyle: { color: s4c, width: 3, type: 'dotted' }, label: { show: true, formatter: '4σ上限', position: 'insideEndTop' } },
      ],
    })
  }
  if (props.chartConfig.includes('s6') && s6Min != null && s6Max != null) {
    mkGroups.push({
      name: '6σ线', color: s6c, items: [
        { xAxis: s6Min, lineStyle: { color: s6c, width: 3, type: 'dotted' }, label: { show: true, formatter: '6σ下限', position: 'insideEndTop' } },
        { xAxis: s6Max, lineStyle: { color: s6c, width: 3, type: 'dotted' }, label: { show: true, formatter: '6σ上限', position: 'insideEndTop' } },
      ],
    })
  }
  // markLine 系列显式 itemStyle.color（图例 marker 与线色严格对应）
  const markLineNames = new Set(mkGroups.map((g) => g.name))
  for (const g of mkGroups) {
    if (g.items.length) {
      series.push({
        name: g.name, type: 'line', data: [],
        itemStyle: { color: g.color },
        markLine: { symbol: 'none', precision: 4, data: g.items },
      })
    }
  }

  if (hasNormal) {
    series.push({ name: '正态分布', type: 'line', data: normalCurve as any[], smooth: true, itemStyle: { color: AXIS.normal }, lineStyle: { color: AXIS.normal, width: 3 }, symbol: 'none', yAxisIndex: normalAxisIdx, z: 10 })
  }

  if (hasKde) {
    series.push({ name: 'KDE曲线', type: 'line', data: kdeCurve, smooth: true, itemStyle: { color: AXIS.kde }, lineStyle: { color: AXIS.kde, width: 3 }, symbol: 'none', yAxisIndex: kdeAxisIdx, z: 10 })
  }

  // 左轴上限：有站点数据时按站点直方图最大百分比向上取整（留顶部空间）
  let leftYMax = 100
  if (hasSiteData) {
    let maxVal = 0
    for (const s of Object.keys(siteHists)) for (const v of siteHists[s]) if (v > maxVal) maxVal = v
    leftYMax = Math.ceil(maxVal / 5) * 5 + 5
  }
  const yAxes: any[] = [{ type: 'value', name: '百分比 (%)', nameTextStyle: { color: AXIS.left, fontWeight: 'bold' }, position: 'left', min: 0, max: leftYMax, axisLabel: { formatter: '{value}%', color: AXIS.left }, axisLine: { show: true, lineStyle: { color: AXIS.left } } }]
  if (hasSiteData) yAxes.push({ type: 'value', name: 'All Site (%)', nameTextStyle: { color: AXIS.allsite, fontWeight: 'bold' }, position: 'right', min: 0, axisLabel: { formatter: '{value}%', color: AXIS.allsite }, axisLine: { show: true, lineStyle: { color: AXIS.allsite } }, splitLine: { show: false } })
  // KDE/正态的独立密度轴保留在 option 里（曲线仍绑各自 yAxisIndex 独立缩放），
  // 但 show:false 不画刻度/轴名/轴线 → 省出 X 轴横向空间（2026-09-06 需求：
  // 去掉占位的密度 Y 轴、曲线照旧显示）。勾选开关仍切换曲线本身显隐。
  if (hasKde) yAxes.push({ type: 'value', name: 'KDE密度', show: false, position: 'left', min: 0, splitLine: { show: false } })
  if (hasNormal) yAxes.push({ type: 'value', name: '概率密度', show: false, position: 'right', min: 0, splitLine: { show: false } })

  const unitStr = r.unit || ''
  const limitStr = (r.lower_limit != null && r.upper_limit != null) ? `Limit [${r.lower_limit.toFixed(4)}, ${r.upper_limit.toFixed(4)}]` : ''
  const titleText = `{name|${props.selectedParam}}  {unit|${unitStr ? `(${unitStr})` : ''}}  {limit|${limitStr || ''}}`

  return {
    title: { text: titleText, left: 'center', top: 6, textStyle: { rich: {
      name: { fontSize: chartFontSize.base, fontWeight: 'bold', color: tc },
      unit: { fontSize: chartFontSize.dense, color: tc, fontWeight: 500 },
      limit: { fontSize: chartFontSize.dense, color: isDark.value ? '#FFB74D' : '#E65100', fontWeight: 600, backgroundColor: isDark.value ? 'rgba(255, 183, 77, 0.15)' : '#FFF3E0', padding: [2, 6], borderRadius: 3 },
    } } },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: colors.value.tooltipBg,
      borderColor: colors.value.tooltipBorder,
      textStyle: { color: colors.value.tooltipText },
      formatter: (params: any) => {
        const items = Array.isArray(params) ? params : [params]
        const first = items[0]
        const firstX = Array.isArray(first.data) ? first.data[0] : first.data.value?.[0]
        let html = `值: ${Number(firstX).toFixed(4)}<br/>`
        for (const p of items) {
          if (markLineNames.has(p.seriesName) || p.seriesName === '正态分布' || p.seriesName === 'KDE曲线') continue
          // 柱系列 data[1] 是钳制后的渲染值，data[2] 才是真实百分比；
          // data[3] 为该 bin 计数（0 表示无计数数据）
          const raw = Array.isArray(p.data) ? p.data : p.data.value
          const y = raw?.[2] ?? raw?.[1]
          if (y != null) {
            const count = raw?.[3] ? `（n=${raw[3]}）` : ''
            html += `${p.seriesName}: ${formatPercent(Number(y))}%${count}<br/>`
          }
        }
        return html
      },
    },
    legend: { data: series.map((s: any) => s.name), top: 'bottom', type: 'scroll', textStyle: { color: tc } },
    toolbox: buildChartToolbox({ name: `${props.selectedParam}_分析` }),
    // 密度轴（KDE/正态）已 show:false 不占位，grid 随之收窄，绘图区更宽
    grid: { top: 55, bottom: 70, left: hasKde ? 70 : 55, right: (hasSiteData && hasNormal) ? 90 : (hasSiteData || hasNormal) ? 80 : 55 },
    xAxis: { type: 'value', name: '', nameLocation: 'middle', nameGap: 28, min: xAxisMin, max: xAxisMax, axisLabel: { rotate: 45, show: true, interval: 0, fontSize: chartFontSize.micro, formatter: formatAxisValue, color: tc }, splitNumber: 24 },
    yAxis: yAxes,
    series,
    // 子集面板滚轮缩放/拖拽平移（默认关）：enableSelection 关时 brush 不绑 mousedown，
    // 与 inside dataZoom 的拖拽平移无冲突；主图不传此 prop ⇒ 保持无缩放。
    ...(props.enableDataZoom ? { dataZoom: [{ type: 'inside', xAxisIndex: 0 }] } : {}),
  }
}

const { chartRef, chartInstance } = useChart(buildOption, [() => props.result, () => props.chartConfig, () => props.rangeType, () => props.barWidthPercent, () => props.barOverlapPercent, () => props.selectedParam, () => props.outlierHandling])

// reactive 包一层：模板里 brush.menu 需要解包后的 BrushMenu（裸对象里的 ref 不自动解包）
const brush = reactive(useChartBrushSelect({
  mode: 'value-range',
  chartInstance,
  container: chartRef,
  enabled: () => props.enableSelection,
  getBinCenters: () => props.result?.bin_centers ?? [],
  onCreate: (sel) => emit('create-subset', sel),
}))
// 切参数清选区（R5）：histResult 切参数时不清空，旧值域会套到新参数上
watch(() => props.selectedParam, () => brush.clearSelection())

/**
 * 右键「排除选中数据」：把选区交给外层（useHistogram 的 exclusions）后即消费。
 * 与「新建子集」同一条框选、不同去处——消费后浮层与菜单一起收掉（选区只展示一次）。
 */
function excludeAndClose() {
  brush.consumeSelection((sel) => emit('exclude-selection', sel))
}

/**
 * 右键「查看数据」：同一次框选只能被消费一次，选区交给父层换算成 /data 深链
 * （直方图没有序列号，父层要用同一份请求体回查 selection_serials —— 本组件不碰路由）。
 */
function viewDataAndClose() {
  brush.consumeSelection((sel) => emit('view-data', sel))
}
void chartRef // bound to <div ref="chartRef"> in template
</script>

<style scoped>
.histogram-chart-wrapper {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.chart-container {
  flex: 1;
  min-height: 0;
  width: 100%;
  /* 框选拖拽双保险：越出画布也不选到周边文本（配合 onNativeMouseDown preventDefault） */
  user-select: none;
}

.outlier-hint-bar {
  flex-shrink: 0;
}

/* KDE 内存降级提示：与 .outlier-hint-bar 同形态（同一条底部信息带、同样不参与
   弹性分配），出现/消失只做 v-if 显隐，不加过渡——否则显隐动画期间图表高度抖动。
   颜色只认语义 token（--warn 在 light/night 各取各的值，R7），不写夜间专用块。 */
.degraded-hint {
  flex-shrink: 0;
  margin-top: 4px;
  padding: 6px 12px;
  border-radius: 4px;
  font-size: var(--p-fs-dense);
  line-height: 1.5;
  color: var(--warn);
  background-color: color-mix(in srgb, var(--warn) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--warn) 30%, transparent);
}
</style>
