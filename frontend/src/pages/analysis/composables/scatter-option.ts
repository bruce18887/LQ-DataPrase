/**
 * 相关性散点图 option 构建（从 CorrelationToolsTab.vue 外移，2026-09-06）。
 *
 * 外移动机：组件撞项目 600 行上限（矩阵联动/meta 行/p 值卡加入后越界），
 * 与 matrix-option.ts 同款处理——r/p 与 option 的显示口径集中一处。
 */
import { chartFontSize } from '../../../theme/typography'
import { minMax } from '../../../utils/minmax'
import { formatAxisValue, buildChartToolbox } from '../../../utils/chart-bar'

export interface ScatterOptionTheme {
  textColor: string
  axisLineColor: string
  tooltipBg: string
  tooltipBorder: string
  tooltipText: string
  /** 回归线颜色（调用方传 colors.seriesColors[3]，图例 marker 同源） */
  regressionColor: string
  /** getSiteColors8(isDark) 结果 */
  siteColors: readonly string[]
  /** 规格限线/标签色（light #C62828 / night #ef5350，与直方图同族） */
  limitColor?: string
}

/** 单轴 meta：测试项单位 + RDL 规格限（后端 x_meta/y_meta） */
export interface AxisMeta {
  unit?: string | null
  lower_limit?: number | null
  upper_limit?: number | null
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/**
 * 卡底规格注记：`X 规格: 0.5 ~ 1.5 V · Y 规格: ≤ 2 mV`。
 * 单侧限用 ≥/≤；某轴无限制显式写「无规格限」；两轴都无限制返回空串
 * （调用方据此隐藏注记行，不占位）。
 */
export function formatSpecNote(xMeta?: AxisMeta | null, yMeta?: AxisMeta | null): string {
  const axisText = (label: string, meta?: AxisMeta | null): string => {
    const unit = typeof meta?.unit === 'string' ? meta.unit.trim() : ''
    const lo = finiteOrNull(meta?.lower_limit)
    const hi = finiteOrNull(meta?.upper_limit)
    if (lo == null && hi == null) return `${label} 规格: 无规格限`
    const suffix = unit ? ` ${unit}` : ''
    if (lo != null && hi != null) {
      return `${label} 规格: ${formatAxisValue(lo)} ~ ${formatAxisValue(hi)}${suffix}`
    }
    return lo != null
      ? `${label} 规格: ≥ ${formatAxisValue(lo)}${suffix}`
      : `${label} 规格: ≤ ${formatAxisValue(hi!)}${suffix}`
  }
  const hasLimits = (meta?: AxisMeta | null) =>
    finiteOrNull(meta?.lower_limit) != null || finiteOrNull(meta?.upper_limit) != null
  if (!hasLimits(xMeta) && !hasLimits(yMeta)) return ''
  return `${axisText('X', xMeta)} · ${axisText('Y', yMeta)}`
}

export interface ScatterAxisState {
  axisModeX: 'data' | 'sigma' | 'custom'
  axisModeY: 'data' | 'sigma' | 'custom'
  sigmaX: number
  sigmaY: number
  customMinX: number
  customMaxX: number
  customMinY: number
  customMaxY: number
  outlierHandling: string
}

export interface ScatterOptionInput {
  /** /analysis/correlation/ 响应（useCorrelation 的 corrResult） */
  result: any
  theme: ScatterOptionTheme
  isLarge: boolean
  showRegression: boolean
  axis: ScatterAxisState
}

/** 线性回归计算 */
export function linearRegression(points: number[][]): { slope: number; intercept: number } {
  const n = points.length
  if (n < 2) return { slope: 0, intercept: 0 }
  let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0
  for (const [x, y] of points) {
    sumX += x; sumY += y; sumXY += x * y; sumX2 += x * x
  }
  const denom = n * sumX2 - sumX * sumX
  if (Math.abs(denom) < 1e-12) return { slope: 0, intercept: sumY / n }
  const slope = (n * sumXY - sumX * sumY) / denom
  const intercept = (sumY - slope * sumX) / n
  return { slope, intercept }
}

/** 轴范围：custom 直用 / sigma 按均值±倍数σ / data 外扩半程 */
export function computeRange(mode: string, sigma: number, cMin: number, cMax: number, vals: number[]) {
  if (mode === 'custom') return { min: cMin, max: cMax }
  if (mode === 'sigma') {
    const m = vals.reduce((a, b) => a + b, 0) / vals.length
    const s = Math.sqrt(vals.reduce((sum, v) => sum + (v - m) ** 2, 0) / vals.length)
    return { min: m - sigma * s, max: m + sigma * s }
  }
  const [dMin, dMax] = minMax(vals)
  const rng = dMax > dMin ? dMax - dMin : 1
  return { min: dMin - rng / 2, max: dMax + rng / 2 }
}

export function buildCorrelationScatterOption(
  { result, theme, isLarge, showRegression, axis }: ScatterOptionInput,
) {
  if (!result) return {}
  const tc = theme.textColor
  const d = result
  // 两轴单位（后端 x_meta/y_meta）：轴名与 tooltip 数值统一带单位，
  // 与 SerialChart 的 `param (unit)` 惯例一致
  const xMeta = (d.x_meta ?? {}) as AxisMeta
  const yMeta = (d.y_meta ?? {}) as AxisMeta
  const xUnit = typeof xMeta.unit === 'string' ? xMeta.unit.trim() : ''
  const yUnit = typeof yMeta.unit === 'string' ? yMeta.unit.trim() : ''
  const xName = xUnit ? `${d.param_x} (${xUnit})` : d.param_x
  const yName = yUnit ? `${d.param_y} (${yUnit})` : d.param_y
  const series: any[] = (d.series_data || []).map(
    (sd: { name: string; data: number[][] }, idx: number) => ({
      name: sd.name, type: 'scatter', data: sd.data, symbolSize: 6,
      itemStyle: { color: theme.siteColors[idx % 8], opacity: 0.6 },
      ...(isLarge ? { large: true } : {}),
    }),
  )
  const allX: number[] = [], allY: number[] = []
  for (const sd of d.series_data || []) for (const pt of sd.data || []) { allX.push(pt[0]); allY.push(pt[1]) }
  const xR = allX.length > 0 ? computeRange(axis.axisModeX, axis.sigmaX, axis.customMinX, axis.customMaxX, allX) : { min: undefined, max: undefined }
  const yR = allY.length > 0 ? computeRange(axis.axisModeY, axis.sigmaY, axis.customMinY, axis.customMaxY, allY) : { min: undefined, max: undefined }

  // Apply outlier clipping to axis ranges
  if (axis.outlierHandling === 'clip') {
    if (d.x_outlier_info?.has_outliers) {
      if (axis.axisModeX === 'data') {
        xR.min = d.x_outlier_info.lower_bound
        xR.max = d.x_outlier_info.upper_bound
      }
    }
    if (d.y_outlier_info?.has_outliers) {
      if (axis.axisModeY === 'data') {
        yR.min = d.y_outlier_info.lower_bound
        yR.max = d.y_outlier_info.upper_bound
      }
    }
  }

  // Regression line
  if (showRegression && allX.length >= 2) {
    const { slope, intercept } = linearRegression(allX.map((x, i) => [x, allY[i]]))
    const [xAllMin, xAllMax] = minMax(allX)
    const xMin = xR.min ?? xAllMin
    const xMax = xR.max ?? xAllMax
    const r2 = (d.pearson_r ?? 0) ** 2
    series.push({
      name: '回归线',
      type: 'line',
      data: [[xMin, slope * xMin + intercept], [xMax, slope * xMax + intercept]],
      // itemStyle.color 与 lineStyle 同源——图例 marker 只取 itemStyle（2026-08-20）
      itemStyle: { color: theme.regressionColor },
      lineStyle: { type: 'dashed', color: theme.regressionColor, width: 2 },
      symbol: 'none',
      tooltip: {
        formatter: () => `回归方程: y = ${slope.toFixed(4)}x + ${intercept.toFixed(4)}<br/>R² = ${r2.toFixed(4)}`,
      },
    })
  }

  // 规格限参考线：独立 silent series 承载 markLine——挂在数据系列上会被图例
  // 联动把线一起藏掉。只画落在当前可视范围（data/sigma/custom 档）内的一侧；
  // 范围外的限值仍由卡底注记给值，不静默扩张用户设定的轴范围。
  const limitColor = theme.limitColor ?? '#C62828'
  const withinRange = (v: number | null, r: { min?: number; max?: number }) => {
    if (v == null) return false
    if (r.min != null && v < r.min) return false
    if (r.max != null && v > r.max) return false
    return true
  }
  const limitItem = (axisKey: 'xAxis' | 'yAxis', v: number, label: string) => ({
    [axisKey]: v,
    lineStyle: { color: limitColor, width: 2, type: 'dashed' },
    label: { show: true, formatter: label, position: 'end', color: limitColor },
  })
  const limitItems: Record<string, unknown>[] = []
  const xLo = finiteOrNull(xMeta.lower_limit)
  const xHi = finiteOrNull(xMeta.upper_limit)
  const yLo = finiteOrNull(yMeta.lower_limit)
  const yHi = finiteOrNull(yMeta.upper_limit)
  if (withinRange(xLo, xR)) limitItems.push(limitItem('xAxis', xLo!, 'LSL'))
  if (withinRange(xHi, xR)) limitItems.push(limitItem('xAxis', xHi!, 'USL'))
  if (withinRange(yLo, yR)) limitItems.push(limitItem('yAxis', yLo!, 'LSL'))
  if (withinRange(yHi, yR)) limitItems.push(limitItem('yAxis', yHi!, 'USL'))
  if (limitItems.length > 0) {
    series.push({
      name: '规格限', type: 'scatter', data: [], silent: true,
      markLine: { silent: true, symbol: 'none', animation: false, data: limitItems },
    })
  }

  return {
    // large 模式下上万 symbol 的入场/更新动画是纯开销，直接关闭
    animation: !isLarge,
    title: { text: `${d.param_x} vs ${d.param_y}`, subtext: `Pearson r = ${d.pearson_r?.toFixed(4) ?? '-'}`, left: 'center', textStyle: { color: tc, fontSize: chartFontSize.base }, subtextStyle: { color: tc, fontSize: chartFontSize.dense } },
    toolbox: buildChartToolbox({ name: `${d.param_x}_vs_${d.param_y}_散点`, extra: { restore: { title: '还原' } }, right: 10 }),
    tooltip: { trigger: 'item', backgroundColor: theme.tooltipBg, borderColor: theme.tooltipBorder, textStyle: { color: theme.tooltipText }, formatter: (p: any) => `${p.seriesName}<br/>${d.param_x}: ${Number(p.value[0]).toFixed(4)}${xUnit ? ` ${xUnit}` : ''}<br/>${d.param_y}: ${Number(p.value[1]).toFixed(4)}${yUnit ? ` ${yUnit}` : ''}` },
    legend: { data: series.map((s: any) => s.name), bottom: 5, type: 'scroll', textStyle: { color: tc } },
    xAxis: { type: 'value', name: xName, nameLocation: 'center', nameGap: 30, min: xR.min, max: xR.max, axisLine: { lineStyle: { color: theme.axisLineColor } }, axisLabel: { fontSize: chartFontSize.micro, formatter: formatAxisValue, color: tc }, nameTextStyle: { color: tc } },
    yAxis: { type: 'value', name: yName, nameLocation: 'center', nameGap: 40, min: yR.min, max: yR.max, axisLine: { lineStyle: { color: theme.axisLineColor } }, axisLabel: { fontSize: chartFontSize.micro, formatter: formatAxisValue, color: tc }, nameTextStyle: { color: tc } },
    // 纯 inside 缩放：slider 条会遮挡散点与图例（2026-11-27 用户点名，同 QQ 图先例）
    dataZoom: [
      { type: 'inside', xAxisIndex: 0 },
      { type: 'inside', yAxisIndex: 0 },
    ],
    series,
  }
}
