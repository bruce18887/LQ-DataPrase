<template>
  <div class="serial-chart-wrapper">
    <!-- 序列列选择器已上提到面板头 controls 槽（SingleParamTab #controls-serial，与齿轮同排）：
         它原先独占一行 24+8=32px，而面板头本就是「一图专属控件」的既定位置。
         高度由 dock 行占比决定（.chart-b 是 minmax(0,1fr) 网格），本容器 flex 列，
         画布 flex:1 吃掉离群条以外的空间。底部 grid.bottom=68 需容纳
         45° 序列号标签 + 轴名 + 图例，过矮会挤压绘图区。 -->
    <div ref="chartRef" class="serial-canvas" />
    <OutlierHintBar
      :mode="outlierHandling || 'off'"
      :outlier-info="data?.outlier_info ?? null"
    />
    <ChartContextMenu
      :menu="brush.menu"
      mode="highlight"
      :can-view-data="lastBrushed !== null"
      @open-subset="openSubsetFromHighlight"
      @view-data="viewDataFromHighlight"
      @clear="onClearHighlight"
      @close="brush.closeMenu"
    />
  </div>
</template>

<script setup lang="ts">
import { chartFontSize } from '../../../theme/typography'
import { computed, reactive, ref, watch } from 'vue'
import { useChart } from '../../../composables/useChart'
import { useEChartsTheme, getChartRenderer } from '../../../utils/echarts-theme'
import { formatAxisValue, getSiteColors8, buildChartToolbox } from '../../../utils/chart-bar'
import { resolveSerialYBounds, jitterForPoint } from '../composables/serial-axis-range'
import { buildLimitTitleOption } from '../composables/chartTitle'
import { useChartBrushSelect } from '../composables/useChartBrushSelect'
import { useSerialHighlight } from '../composables/useSerialHighlight'
import { useSubsetPanels } from '../composables/useSubsetPanels'
import { pickHighlightPoints } from '../composables/serialHighlight'
import { chipKey, mergeChips, type ChartSelection, type ChipRef, type DataPoint } from '../composables/selectionGeometry'
import OutlierHintBar from './OutlierHintBar.vue'
import ChartContextMenu from './ChartContextMenu.vue'

const props = withDefaults(defineProps<{
  data: any
  outlierHandling?: 'clip' | 'exclude' | 'off'
  /** 按 Site 拆分小多图（状态由父级 useSerialChartSettings 持有） */
  splitBySite?: boolean
  /** 生效点径（自动档或手动覆盖后） */
  symbolSize?: number
  /** 生效透明度 0-1 */
  opacity?: number
  /** 取值区间档位：轴并集恒定包含 RDL 与当前档位两对限值，本字段只作诊断标注透传
   *  （watch 它仍必要：切档时先重绘，等新响应落地再按新数据收口） */
  rangeType?: string
  /** 纵向抖动：把同一量化电平上的点上下微移以显出层内密度（默认关） */
  jitter?: boolean
  /** 框选子集（spec §5.3）：默认关，仅单参数 Serial 面板开启 */
  enableSelection?: boolean
}>(), { splitBySite: false, symbolSize: 6, opacity: 0.85, rangeType: '', jitter: false, enableSelection: false })
// 「查看数据」只把选区交给父层（useViewDataJump），路由动作不在图表组件里发生
const emit = defineEmits<{ 'view-data': [sel: ChartSelection] }>()
const { colors, isDark } = useEChartsTheme()

// 会话级芯片高亮单例（Task 4）：rect 框选立即消费 → 按 serial 高亮，跨参数保持。
// 渲染以 props.enableSelection 为闸，其它页面的 SerialChart 不显示单参数 tab 的高亮。
const highlight = useSerialHighlight()
const subsetPanels = useSubsetPanels()
// 各 lane 绘制点集（x=轴下标, y=绘制值含 jitter/锚定, serial=真实序列号）。
// 只在 buildOption 里同步写出、只在框选 mouseup 时读——不 watch，避免渲染循环。
const displayLanes = ref<{ points: DataPoint[] }[]>([])
// 「查看数据」的唯一来源：最近一次矩形框选（mouseup 立即消费的那一份）。
// highlight.serials 是 框选 ∪ 子集面板 的并集（子集面板需要这份并集），
// 直接拿它跳转会把用户没框过的芯片带进深链；没有框选记录（仅高亮）时
// 「查看数据」不显示。
const lastBrushed = ref<ChartSelection | null>(null)

// 大数据量（≥5000 点）启用 ECharts 官方 large 模式：每个系列只渲染 1 个
// path 元素（类型化数组 + 单次绘制），SVG/canvas 渲染器下均生效，避免
// 上万散点产生上万 DOM 节点拖垮首屏/缩放/切参数。
const pointCount = computed(() =>
  (props.data?.series_data || []).reduce(
    (sum: number, sd: { data?: unknown[] }) => sum + (sd.data?.length ?? 0), 0))
const isLarge = computed(() => pointCount.value >= 5000)

// 点径/透明度/按 Site 拆分的状态与「自动档」逻辑上提到 useSerialChartSettings
// （齿轮面板在标题栏、由 SingleParamTab 渲染），本组件只消费 props.symbolSize/
// props.opacity/props.splitBySite。

function buildOption() {
  if (!props.data) { displayLanes.value = []; return {} }
  const tc = colors.value.textColor
  const d = props.data
  const param = d.param || ''
  const unit = d.unit || ''
  const serialCol = d.serial_col || 'Serial'
  const continuousSerials = d.continuous_serials || []

  // category 轴上数值 x 会被 ECharts 当作**索引**而不是类别名匹配：序列号从
  // 1 开始（本项目 e2e fixture 即 Serial_No=1..6）时每个点右移一格，末颗 die
  // 画出绘图区外；有序号空洞时错位量 = 最小序列号，tooltip 的真实序列号与
  // 轴标签互相矛盾。统一映射 serial → 轴下标；字符串序列号路径本就按 label
  // 匹配，不走此映射。映射不到的值（不应发生）保持原值兜底。
  const serialIndex = new Map<number, number>()
  continuousSerials.forEach((s: unknown, i: number) => {
    if (typeof s === 'number') serialIndex.set(s, i)
  })
  const serialLabelIndex = new Map<string, number>()
  continuousSerials.forEach((s: unknown, i: number) => {
    if (typeof s === 'string') serialLabelIndex.set(s, i)
  })

  // —— Y 轴范围：数据自适应 ∪ RDL 原限 ∪ 当前档位范围限 ——
  // 规则与不变量（正常点永不被裁 / 两对限值同时可见且各自外侧留余量）抽在
  // serial-axis-range.ts，由 T2 跑全组合；此处只按 lane 各调一次：合并 = 全体点集，
  // 拆分 = 各 lane 自身点集，而两对限值对所有 lane 相同（拆分后跨 Site 的纵向刻度
  // 因此第一次可比 —— 旧实现每 lane 各自贴合自身数据，刻度互不可比）。
  // 轴并集只影响「看得见哪里」：RDL 档的 range_lower/upper 数值上等于 RDL，但后端
  // 不画「范围限」组 —— 有没有范围线由 marks 决定，不看这两个字段。
  const outlierInfo = d.outlier_info
  const siteSeriesRaw: { name: string; data: number[][]; site?: number | string }[] =
    d.series_data || []
  const siteColors = getSiteColors8(isDark.value)
  const split = props.splitBySite && siteSeriesRaw.length >= 2
  const laneCount = split ? siteSeriesRaw.length : 1

  const laneBounds: [number, number][] = (laneCount === 1
    ? [siteSeriesRaw.flatMap((sd) => sd.data || [])]
    : siteSeriesRaw.map((sd) => sd.data || [])
  ).map((points) => resolveSerialYBounds({
    points,
    fallback: [d.y_min, d.y_max],
    originalLower: d.lower_limit,
    originalUpper: d.upper_limit,
    rangeLower: d.range_lower,
    rangeUpper: d.range_upper,
    rangeType: props.rangeType,
    outlierInfo,
    outlierHandling: props.outlierHandling || 'off',
  }))

  /**
   * 点格式 [serial, value|null, is_fail, anchor]（无 bin 列的文件为 [serial, value]）。
   * anchor: 0=正常 1=无测量值 2=值>后端 y_max 3=值<后端 y_min。超界点锚定到**可见**
   * 轴边缘——轴范围只由 anchor==0 的点与两对限值窗（RDL / 当前档位）决定，
   * 绝不因超界点的绝对值而扩展，
   * 不锚定的话巨大的 fail 值（如 Kelvin 10000）会被整段裁切，图上根本看不到 fail 点。
   * 无测量值（anchor=1）不绘制：画在
   * X 轴底部会被误读成 0 值数据点（其颗数仍计入响应 fail_count，但图上不再显示颗数）。
   */
  function toPoint(p: number[], lo: number, hi: number, site?: number | string) {
    const [s, v, isFail, anchor] = p
    const a = anchor ?? 0
    const fail = (isFail ?? 0) === 1
    if (a === 1) return null
    const y = a === 2 ? hi : (a === 3 ? lo : v)
    const x = typeof s === 'number' ? (serialIndex.get(s) ?? s) : s
    // 抖动只加在绘制坐标上，realY 仍是真值 → tooltip / 导出读到的都是原始测量值
    const jy = jitterForPoint(x, a, v, hi - lo, props.jitter)
    return {
      value: [x, typeof y === 'number' ? y + jy : y, isFail ?? 0, a],
      realY: v,
      realSerial: s,
      site,
      isFail: fail,
      anchor: a,
    }
  }

  // —— fail/超界点不拆独立强调层：随 Site 系列着色（2026-09-13 按用户反馈回退
  // §1.3 强调层：并集层名易被误读为「红点=超界」）；anchor=1（无值）仍不绘制 ——
  const siteData: any[][] = siteSeriesRaw.map((sd, idx) => {
    const bounds = laneBounds[split ? idx : 0]
    return (sd.data || [])
      .map((p: number[]) => toPoint(p, bounds[0], bounds[1], sd.site))
      .filter((pt: any) => pt !== null)
  })
  // lane 口径 = grid 口径：拆分一 site 一 lane；合并模式所有 site 同画 grid 0，
  // 必须并成单 lane——否则 mouseup 按 grids[i] 取 lanes[i] 只命中首个 site 的点
  const laneGroups: any[][] = split ? siteData : [siteData.flat()]
  displayLanes.value = laneGroups.map((arr) => ({
    points: arr.map((pt: any) => ({
      x: typeof pt.value[0] === 'number' ? pt.value[0] : (serialLabelIndex.get(pt.realSerial) ?? -1),
      y: pt.value[1] as number,
      serial: pt.realSerial as number | string,
      site: pt.site as number | string | undefined,
    })),
  }))
  // 绘制序：最密垫底（spec §1.2）——按点数降序赋 z；数组序保持 site 升序
  // （图例顺序与直方图等其它图表一致的既有约定）。密度口径取实际绘制点数
  // （fail/超界点随 Site 系列着色、参与带层叠），与视觉上的散点带浓淡一致。
  const counts = siteData.map((sd) => sd.length)
  const zOfSite = new Map<number, number>()
  counts
    .map((_, i) => i)
    .sort((a, b) => counts[b] - counts[a])
    .forEach((idx, rank) => zOfSite.set(idx, 2 + rank))

  // 高亮激活闸（Task 4）：仅 enableSelection 开且有命中 serial 时生效。
  // 激活时底层 site 系列降透明（≤0.25），让高亮芯片凸显；其它页面不受影响。
  const highlightActive = props.enableSelection && highlight.serials.value.length > 0
  const series: any[] = siteSeriesRaw.map((sd, idx) => ({
    name: sd.name, type: 'scatter',
    data: siteData[idx],
    ...(split ? { xAxisIndex: idx, yAxisIndex: idx } : {}),
    symbolSize: props.symbolSize,
    itemStyle: { color: siteColors[idx % 8], opacity: highlightActive ? Math.min(props.opacity, 0.25) : props.opacity },
    ...(split ? {} : { z: zOfSite.get(idx) }),
    ...(isLarge.value ? { large: true } : {}),
  }))

  let grids: any[]
  let xAxes: any[]
  let yAxes: any[]
  let dataZoom: any[]
  // —— 轴/网格：合并单面板；拆分 N 条 lane（每 lane = 自身数据 ∪ 共享限值窗）——
  if (split) {
    // 拆分小多图：纵向可用区从旧的 60% 提到 68%（lane 更高）；bottom 22% 需容纳
    // 末 lane 的 45° X 标签 + 轴名(nameGap 30) + 图例(绝对 bottom:5，否则会压轴名)
    const topStart = 10
    const bottomReserve = 22
    const lanePct = (100 - topStart - bottomReserve) / laneCount
    const laneGap = Math.min(1.5, lanePct * 0.15)
    grids = siteSeriesRaw.map((_, i) => ({
      left: 60, right: 16,
      top: `${topStart + i * lanePct}%`,
      height: `${Math.max(lanePct - laneGap, 3)}%`,
    }))
    xAxes = siteSeriesRaw.map((_, i) => xAxisDef(i, i === laneCount - 1))
    yAxes = siteSeriesRaw.map((sd, i) => yAxisDef(i, laneBounds[i], sd.name, siteColors[i % 8]))
    dataZoom = [{ type: 'inside', xAxisIndex: siteSeriesRaw.map((_, i) => i), moveOnMouseMove: !props.enableSelection }]
  } else {
    // 合并单面板：显式收紧四边留白（旧实现 left/right 走 ECharts 默认 10%，
    // 超宽屏下左右各浪费上百像素）；right 留出 markLine 的 end 位置标签；
    // top 32 = 单行 rich 标题块的实测底边：title.top 4 + 文本行高 18 + ECharts title
    // 默认 padding 5×2（Chromium 实测：文字墨迹底边 27.5，Limit 徽标底座 26）。
    // 旧值 48 = 标题 + itemGap + 副标题 的标定，副标题下线后那 16px 全是死区
    grids = [{ left: 60, right: 48, top: 32, bottom: 68 }]
    xAxes = [xAxisDef(0, true)]
    yAxes = [yAxisDef(0, laneBounds[0], null)]
    dataZoom = [{ type: 'inside', xAxisIndex: [0], moveOnMouseMove: !props.enableSelection }]
  }

  /** markLine 贴边钳制：超出该 lane 可见范围的参考线钉到轴边并加 ↑/↓（标题的
      Limit 徽标已显示数值 LSL/USL，箭头只提示「贴边且真实值更外」）。不改 d.marks 本体。
      两对限值（规格限 @RDL 与范围限 @当前档位）已被轴并集盖住、走不到这里；
      仍会命中的是 σ 线（3σ/4σ/6σ，其绝对值可达数据带宽的数十倍）以及未入框的其余 mark。 */
  function clampMarkLine(ml: any, lo: number, hi: number) {
    if (!ml?.data) return ml
    return {
      ...ml,
      data: ml.data.map((it: any) => {
        if (it.yAxis == null) return it
        let v = it.yAxis
        let suf = ''
        if (v > hi) { v = hi; suf = ' ↑' } else if (v < lo) { v = lo; suf = ' ↓' }
        if (!suf) return it
        const f = it.label?.formatter
        return {
          ...it,
          yAxis: v,
          label: it.label ? { ...it.label, formatter: `${typeof f === 'string' ? f : ''}${suf}` } : it.label,
        }
      }),
    }
  }

  function xAxisDef(i: number, showLabel: boolean) {
    return {
      type: 'category', data: continuousSerials, gridIndex: i,
      axisLine: { lineStyle: { color: colors.value.axisLineColor } },
      ...(showLabel
        ? {
            name: serialCol, nameTextStyle: { color: tc },
            nameLocation: 'middle', nameGap: 30,
            axisLabel: { rotate: 45, interval: 'auto', fontSize: chartFontSize.micro, color: tc },
          }
        : { axisLabel: { show: false }, axisTick: { show: false } }),
    }
  }
  function yAxisDef(i: number, bounds: [number, number], laneName: string | null, laneColor?: string) {
    return {
      type: 'value', gridIndex: i, min: bounds[0], max: bounds[1],
      axisLine: { lineStyle: { color: colors.value.axisLineColor } },
      axisLabel: { formatter: formatAxisValue, fontSize: chartFontSize.micro, color: tc },
      ...(laneName
        ? {
            name: laneName, nameLocation: 'middle', nameGap: 48, nameRotate: 90,
            nameTextStyle: { color: laneColor, fontSize: chartFontSize.micro, fontWeight: 'bold' },
          }
        : {
            name: unit ? `${param} (${unit})` : param,
            nameTextStyle: { color: tc }, nameLocation: 'middle', nameGap: 40,
          }),
    }
  }

  // 参考线 z 恒高于 site 层（2..N+1）：N≤16 时 20 够，
  // 更大 site 数随 N 抬升（极端边界防御）
  const markZ = Math.max(20, siteSeriesRaw.length + 4)
  // 参考线按 lane 复制（同名系列，图例单项控制全 lane）
  for (const mark of d.marks || []) {
    const lineColor = mark.markLine?.data?.[0]?.lineStyle?.color
    for (let lane = 0; lane < laneCount; lane++) {
      series.push({
        name: mark.name, type: mark.type || 'scatter', data: mark.data || [],
        // markLine 的 z 不继承宿主 series（ECharts MarkerView 取 MarkLineModel 自身 z，
        // 默认 5）——site z 可达 N+1，必须显式抬到 markZ 保证参考线恒在数据带之上。
        // 参考线按本 lane 的可见范围贴边钳制（超出则钉到轴边 + ↑/↓）。
        markLine: mark.markLine
          ? { ...clampMarkLine(mark.markLine, laneBounds[lane][0], laneBounds[lane][1]), z: markZ }
          : mark.markLine,
        silent: true,
        xAxisIndex: lane, yAxisIndex: lane, z: markZ,
        ...(lineColor ? { itemStyle: { color: lineColor } } : {}),
      })
    }
  }

  // 拆分模式图例只留参考线条目（lane 即 site 图例，去重复表达）
  const markNames = (d.marks || []).map((m: any) => m.name)
  const legendData = split ? markNames : series.map((s: any) => s.name)

  // 高亮叠加层（Task 4）：必须在 legendData 计算之后 push——图例不含「高亮芯片」。
  // 点对象原样复用 laneGroups（全字段 value/realY/realSerial/isFail/anchor），
  // tooltip 沿用现有 formatter。品牌色读 CSS 变量，双主题自动跟随。
  if (highlightActive) {
    const brand = getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() || '#409eff'
    // 点级 chips 精确匹配；子集 value_range 固化的 serials 与 legacy brush 仍 serial 级展开
    const hitLanes = pickHighlightPoints(laneGroups, {
      chips: highlight.chips.value,
      serials: [...highlight.brushSerials.value, ...highlight.subsetSerials.value],
    })
    hitLanes.forEach((pts, lane) => {
      if (!pts.length) return
      series.push({
        name: '高亮芯片', type: 'scatter', data: pts,
        ...(split ? { xAxisIndex: lane, yAxisIndex: lane } : {}),
        symbolSize: props.symbolSize + 2,
        itemStyle: { color: brand, opacity: 1 },
        z: markZ + 1,
        ...(isLarge.value ? { large: true } : {}),
      })
    })
  }

  return {
    // large 模式下上万 symbol 的入场/更新动画是纯开销，直接关闭
    animation: !isLarge.value,
    // 标题块两种模式都贴顶（top 4）：合并模式此前不写 top，吃 ECharts 默认 15，
    // 那 15px 是白给的。三段（参数名/单位/Limit 徽标）与直方图同源在 chartTitle.ts；
    // split 态保留 itemGap 键以维持既有 option 形状：副标题 Pass/Fail 下线后
    // itemGap 已无 text↔subtext 这一对作用对象，该键暂无实际效果。
    title: {
      ...buildLimitTitleOption({
        title: `${param} Serial分布`, unit, lower: d.lower_limit, upper: d.upper_limit, top: 4,
        isDark: isDark.value, textColor: tc, fontSizeBase: chartFontSize.base, fontSizeDense: chartFontSize.dense,
      }),
      ...(split ? { itemGap: 6 } : {}),
    },
    tooltip: {
      trigger: 'item',
      backgroundColor: colors.value.tooltipBg,
      borderColor: colors.value.tooltipBorder,
      textStyle: { color: colors.value.tooltipText },
      formatter: (p: any) => {
        const pt = p.data || {}
        const anchor = pt.anchor ?? 0
        // value[0] 是轴下标（category 映射），真实序列号在 realSerial
        let html = `${p.seriesName}<br/>${serialCol}: ${pt.realSerial ?? p.value[0]}`
        if (pt.site !== undefined && p.seriesName === '高亮芯片') html += `<br/>Site: ${pt.site}`
        html += `<br/>结果: ${pt.isFail ? 'FAIL' : 'PASS'}`
        html += `<br/>Value: ${Number(pt.realY ?? p.value[1]).toFixed(4)}`
        if (anchor === 2) html += '<br/>超出显示范围（真实值偏大）'
        if (anchor === 3) html += '<br/>超出显示范围（真实值偏小）'
        return html
      },
    },
    // 图例在最底（与直方图同款：底部只留 图例 + 轴标签，无 dataZoom 滑块占位）
    legend: { data: legendData, bottom: 5, type: 'scroll', textStyle: { color: tc } },
    toolbox: buildChartToolbox({ name: `${param}_Serial分布` }),
    xAxis: xAxes,
    yAxis: yAxes,
    dataZoom,
    grid: grids,
    series,
  }
}

// 大数据量强制 canvas（SVG 渲染器对 large 符号仍会为每点发射 DOM 元素；
// canvas 无 DOM 节点，官方推荐大数据散点必用 canvas）；小数据量跟随用户全局设置
const { chartRef, chartInstance } = useChart(
  buildOption,
  [() => props.data, () => props.outlierHandling, () => props.symbolSize, () => props.opacity, () => props.splitBySite, () => props.rangeType, () => props.jitter, () => highlight.serials.value],
  'chartRef',
  () => (isLarge.value ? 'canvas' : getChartRenderer()),
)

// reactive 包一层：模板里 brush.menu 需要解包后的 BrushMenu（裸对象里的 ref 不自动解包）
const brush = reactive(useChartBrushSelect({
  mode: 'rect',
  chartInstance,
  container: chartRef,
  enabled: () => props.enableSelection,
  getLanes: () => displayLanes.value,
  serialCol: () => props.data?.serial_col,
  siteCol: () => props.data?.site_col,
  // Task 4：mouseup 立即消费选区 → 高亮接管（浮层只闪一次）；无选区但有高亮也可右键
  immediate: true,
  canMenu: () => highlight.serials.value.length > 0,
  // 立即消费回调就是本组件的「框选落点」：记一份原始选区给「查看数据」，
  // 高亮并集另由 useSerialHighlight 维护（子集面板仍需要并集）。
  onCreate: (sel) => {
    if (sel.kind !== 'chips' && sel.kind !== 'serials') return
    lastBrushed.value = sel
    highlight.set(sel)
  },
}))
// 框选记录必须仍在高亮集合里才有效：切文件（高亮清空）、「清除高亮」（可能只剩
// 子集面板的芯片）、以及任何把框选芯片移出并集的变化都要作废，否则菜单会拿着
// 旧文件的/已被清掉的框选去拼深链。判据是「每个框选芯片仍在并集中」——
// chips 按点级身份核对（同 serial 的其它 Site 不算），serials 仍按 serial 核对。
watch([() => highlight.serials.value, () => highlight.chips.value], () => {
  const rec = lastBrushed.value
  if (!rec) return
  const liveSerials = new Set(highlight.serials.value)
  if (rec.kind === 'serials') {
    if (!rec.serials.every((s) => liveSerials.has(s))) lastBrushed.value = null
    return
  }
  if (rec.kind !== 'chips') return
  const liveChips = new Set(highlight.chips.value.map(chipKey))
  const keep = rec.chips.every((c) => liveChips.has(chipKey(c)) || liveSerials.has(c.serial))
  if (!keep) lastBrushed.value = null
})
// 切参数不清高亮（R5 显式例外）：选区已在 mouseup 消费为会话级 serial 集合，
// 同一批芯片跨参数重画；切文件由 useSerialHighlight 内部 watch(fileId) 清。

/** 「清除高亮」只清 brush 那份，菜单必须一并收起——否则留下一个点了没反应的菜单。 */
function onClearHighlight() {
  highlight.clear()
  brush.closeMenu()
}

/**
 * A 案：菜单对「当前高亮集合」开子图（并集语义保留——子集面板需要它）。
 * 面板并集贡献时 brush 的 serialCol 可能已被清空；优先沿用面板选区记录的列，
 * 再退回图表现行解析出的列，避免用自动探测的另一序列列静默圈错芯片。
 * 「查看数据」不走这里（见 `viewDataFromHighlight`）。
 */
function highlightSelection(): ChartSelection | null {
  const serials = highlight.serials.value
  if (!serials.length) return null
  const panelCols = new Set<string>()
  for (const p of subsetPanels.panels.value) {
    if ((p.selection.kind === 'serials' || p.selection.kind === 'chips') && p.selection.serial_col) {
      panelCols.add(p.selection.serial_col)
    }
  }
  const panelCol = panelCols.size === 1 ? [...panelCols][0] : undefined
  // 当前高亮并集的点级物化：brush/subset chips 原样 + value_range 固化的 serials
  // 按本图已绘制点展开（同 serial 的每个 Site 各一颗，与视觉高亮一致）。
  const serialSet = new Set(highlight.subsetSerials.value)
  const chips = mergeChips([
    highlight.chips.value,
    ...displayLanes.value.map((lane) => lane.points
      .filter((p) => serialSet.has(p.serial))
      .map((p): ChipRef => (p.site === undefined
        ? { serial: p.serial }
        : { site: p.site, serial: p.serial }))),
  ])
  if (!chips.length) {
    // 无绘制点可物化（无 Site 列/空图）→ 退回 serial 级，保持旧行为
    return {
      kind: 'serials',
      serials: [...serials],
      serial_col: highlight.serialCol.value ?? panelCol ?? props.data?.serial_col,
    }
  }
  return {
    kind: 'chips',
    chips,
    serial_col: highlight.serialCol.value ?? panelCol ?? props.data?.serial_col,
    site_col: highlight.siteCol.value ?? props.data?.site_col,
  }
}

function openSubsetFromHighlight() {
  const sel = highlightSelection()
  brush.closeMenu()
  if (sel) subsetPanels.create(sel)
}

/**
 * 右键「查看数据」：只认最近一次矩形框选（`lastBrushed`），序列号已知 ⇒
 * 父层直接换算深链，不发请求。**不得**退回 `highlightSelection()`：那是
 * 框选 ∪ 子集面板的并集，会跳到用户没框过的芯片；没有框选记录时菜单项不显示。
 */
function viewDataFromHighlight() {
  brush.closeMenu()
  if (lastBrushed.value) emit('view-data', lastBrushed.value)
}
void chartRef // bound to <div ref="chartRef"> in template
</script>

<style scoped>
/* 外层是 ChartPanel 的 .chart-b（minmax(0,1fr) 网格），本容器 flex 列：
   画布 flex:1 吃掉离群条以外的空间 */
.serial-chart-wrapper {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
}
.serial-canvas {
  flex: 1;
  min-height: 0;
  width: 100%;
  /* 框选拖拽双保险：越出画布也不选到周边文本（配合 onNativeMouseDown preventDefault） */
  user-select: none;
}
</style>
