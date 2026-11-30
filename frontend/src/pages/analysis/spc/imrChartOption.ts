import type { SpcImrResponse } from '../../../types'

export function buildImrChartProjection(response: SpcImrResponse) {
  const coord = (rowIndex: number, value: number): [number, number] => [rowIndex + 1, value]

  return {
    iData: response.points.map((point) => coord(point.row_index, point.value)),
    mrData: response.moving_ranges.map((point) => coord(point.row_index, point.value)),
    iViolationData: response.violations
      .filter((violation) => violation.kind === 'I')
      .map((violation) => coord(violation.row_index, violation.value)),
    mrViolationData: response.violations
      .filter((violation) => violation.kind === 'MR')
      .map((violation) => coord(violation.row_index, violation.value)),
  }
}

/**
 * 收尾噪声按**有效数字**削，不按固定小数位。
 * 旧的 `Math.round(value * 1e10) / 1e10` 两头都会坏：|v| < 5e-11 时非零步长被压成 0
 * （1e-12 量级的列整条轴坍到零线上，负下限也被抹成 -0）；|v| > ~1.8e298 时 `v * 1e10`
 * 先溢出成 Infinity，轴域变成非有限值。`toPrecision` 只削相对尾数，量级无关。
 */
function roundSignificant(value: number, digits = 12): number {
  if (value === 0 || !Number.isFinite(value)) return value
  return Number(value.toPrecision(digits))
}

/** 1 / 2 / 2.5 / 5 × 10^k：与 Minitab 默认刻度的疏密接近。 */
export function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1
  const exponent = Math.floor(Math.log10(raw))
  const magnitude = 10 ** exponent
  const normalized = raw / magnitude
  const nice = normalized <= 1 ? 1
    : normalized <= 2 ? 2
      : normalized <= 2.5 ? 2.5
        : normalized <= 5 ? 5 : 10
  return nice * magnitude
}

export function calculateImrAxisBounds(
  values: readonly number[],
  controlLimits: readonly number[],
  options: { minZero?: boolean } = {},
) {
  let min = Infinity
  let max = -Infinity
  for (const value of [...values, ...controlLimits]) {
    if (!Number.isFinite(value)) continue
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null
  if (min === max) {
    const padding = Math.max(Math.abs(min) * 0.1, 1)
    min -= padding
    max += padding
  }
  const padding = (max - min) * 0.05
  const minZero = options.minZero === true
  const low = minZero ? Math.max(0, min - padding) : min - padding
  const high = max + padding
  const step = niceStep((high - low) / 5)
  let niceMin = Math.floor(low / step) * step
  let niceMax = Math.ceil(high / step) * step
  if (minZero) niceMin = Math.max(0, niceMin)
  if (niceMin === niceMax) niceMax = niceMin + step
  const safeStep = Number.isFinite(step) && step > 0 ? step : null
  if (safeStep === null) return null
  const bounds = {
    min: roundSignificant(niceMin),
    max: roundSignificant(niceMax),
    step: roundSignificant(safeStep),
  }
  // 溢出行（high/low 本身已是 ±Infinity 的极端列）交回 ECharts 自动定标，别把非有限 domain 塞进 option。
  if (!Number.isFinite(bounds.min) || !Number.isFinite(bounds.max) || !Number.isFinite(bounds.step)) return null
  return bounds
}

export function calculateImrXBounds(rows: readonly number[]) {
  const finite = rows.filter((row) => Number.isFinite(row))
  if (finite.length === 0) return null
  const min = Math.min(...finite)
  const max = Math.max(...finite)
  return min === max ? { min: min - 1, max: max + 1 } : { min, max }
}

interface ImrChartTheme {
  colors: {
    errorColor: string
    brandColor: string
    backgroundColor: string
    seriesColors: readonly string[]
  }
  base: Record<string, any>
  fontFamily: string
  micro: number
  dense: number
  toolbox: (options: { name: string; right: number; top: number }) => Record<string, unknown>
  formatAxisValue: (value: number) => string
  formatTooltipValue: (value: number) => string
  formatImrTooltip: (
    params: any,
    violationReasons: ReadonlyMap<string, string>,
    formatValue: (value: number) => string,
  ) => string
}

function buildImrControlLines(
  prefix: 'I' | 'MR',
  values: readonly [number, number, number],
  colors: ImrChartTheme['colors'],
  limitLabel: Record<string, unknown>,
  axisSpan: number,
  axisMin: number,
) {
  const groups: { value: number; suffixes: string[] }[] = []
  for (const [suffix, value] of [['UCL', values[0]], ['CL', values[1]], ['LCL', values[2]]] as const) {
    const group = groups.find((candidate) => candidate.value === value)
    if (group) group.suffixes.push(suffix)
    else groups.push({ value, suffixes: [suffix] })
  }
  const hasDistinctLimits = groups.length > 1
  const lowLabelCollides = hasDistinctLimits && axisSpan > 0
    && (values[0] - values[2]) / axisSpan < 0.08
  const lclOnAxis = hasDistinctLimits && values[2] === axisMin
  return groups.map((group) => {
    const color = group.suffixes.includes('CL') ? colors.brandColor : colors.errorColor
    const centerOnly = hasDistinctLimits && group.suffixes.length === 1 && group.suffixes[0] === 'CL'
    const lowGroup = !group.suffixes.includes('UCL')
    const lowCollision = lowGroup && (lowLabelCollides || lclOnAxis)
    return {
      name: `${prefix} ${group.suffixes.join(' / ')}`, yAxis: group.value,
      lineStyle: { color, type: 'dashed' },
      label: { ...limitLabel, color, show: !centerOnly && !lowCollision },
    }
  })
}

export function buildImrChartOption(response: SpcImrResponse, theme: ImrChartTheme): Record<string, any> {
  const { colors, base, fontFamily, micro, dense, toolbox, formatAxisValue, formatTooltipValue, formatImrTooltip } = theme
  const projection = buildImrChartProjection(response)
  const xBounds = calculateImrXBounds([
    ...projection.iData,
    ...projection.mrData,
    ...projection.iViolationData,
    ...projection.mrViolationData,
  ].map((point) => point[0]))
  const limits = response.limits
  const iBounds = calculateImrAxisBounds(
    [...projection.iData, ...projection.iViolationData].map((point) => point[1]),
    limits ? [limits.i_lcl, limits.i_cl, limits.i_ucl] : [],
  )
  const mrBounds = calculateImrAxisBounds(
    [...projection.mrData, ...projection.mrViolationData].map((point) => point[1]),
    limits ? [limits.mr_lcl, limits.mr_cl, limits.mr_ucl] : [],
    { minZero: true },
  )
  const violationReasons = new Map(
    response.violations.map((violation) => [`${violation.kind}:${violation.row_index}`, violation.reason]),
  )
  const limitLabel = {
    show: true,
    position: 'insideEndTop',
    fontFamily,
    fontSize: micro,
    backgroundColor: colors.backgroundColor,
    padding: [1, 2],
    formatter: (params: any) => `${params.name} ${formatAxisValue(Number(params.value))}`,
  }
  const iLines = limits ? buildImrControlLines(
    'I', [limits.i_ucl, limits.i_cl, limits.i_lcl], colors, limitLabel,
    iBounds ? iBounds.max - iBounds.min : 0,
    iBounds ? iBounds.min : 0,
  ) : []
  const mrLines = limits ? buildImrControlLines(
    'MR', [limits.mr_ucl, limits.mr_cl, limits.mr_lcl], colors, limitLabel,
    mrBounds ? mrBounds.max - mrBounds.min : 0,
    mrBounds ? mrBounds.min : 0,
  ) : []
  const showSymbol = !response.sampling.downsampled && response.points.length <= 300

  return {
    ...base,
    animation: false,
    legend: {
      ...base.legend,
      data: ['I', 'MR', 'I 超限', 'MR 超限'],
      top: 4,
      left: 'center',
      textStyle: { ...base.legend.textStyle, fontFamily, fontSize: dense },
    },
    tooltip: {
      ...base.tooltip,
      trigger: 'item',
      textStyle: { ...base.tooltip.textStyle, fontFamily, fontSize: dense },
      formatter: (params: any) => formatImrTooltip(params, violationReasons, formatTooltipValue),
    },
    toolbox: toolbox({ name: `${response.param}_SPC_IMR`, right: 8, top: 4 }),
    grid: [
      { ...base.grid, top: 48, height: '38%', left: 64, right: 92 },
      { ...base.grid, top: '58%', height: '30%', left: 64, right: 92 },
    ],
    xAxis: [
      {
        ...base.xAxis, type: 'value', gridIndex: 0,
        ...(xBounds ? { min: xBounds.min, max: xBounds.max } : {}),
        axisLabel: { ...base.xAxis.axisLabel, show: false, fontFamily, fontSize: micro },
      },
      {
        ...base.xAxis, type: 'value', gridIndex: 1,
        ...(xBounds ? { min: xBounds.min, max: xBounds.max } : {}),
        name: '原始行号', nameLocation: 'middle', nameGap: 28,
        axisLabel: {
          ...base.xAxis.axisLabel,
          formatter: (value: number | string) => formatAxisValue(Number(value)),
          fontFamily, fontSize: micro,
        },
        nameTextStyle: { ...base.xAxis.nameTextStyle, fontFamily, fontSize: dense },
      },
    ],
    yAxis: [
      {
        ...base.yAxis, type: 'value', gridIndex: 0, name: '单值', nameLocation: 'middle', nameGap: 38,
        ...(iBounds ? { min: iBounds.min, max: iBounds.max } : {}),
        axisLabel: { ...base.yAxis.axisLabel, formatter: formatAxisValue, fontFamily, fontSize: micro },
        nameTextStyle: { ...base.yAxis.nameTextStyle, fontFamily, fontSize: dense },
      },
      {
        ...base.yAxis, type: 'value', gridIndex: 1, name: '移动极差', nameLocation: 'middle', nameGap: 42,
        ...(mrBounds ? { min: mrBounds.min, max: mrBounds.max } : {}),
        axisLabel: { ...base.yAxis.axisLabel, formatter: formatAxisValue, fontFamily, fontSize: micro },
        nameTextStyle: { ...base.yAxis.nameTextStyle, fontFamily, fontSize: dense },
      },
    ],
    series: [
      {
        name: 'I', type: 'line', xAxisIndex: 0, yAxisIndex: 0,
        data: projection.iData, connectNulls: false, showSymbol, symbol: 'circle', symbolSize: 4,
        lineStyle: { color: colors.seriesColors[0], width: 1.2 },
        itemStyle: { color: colors.seriesColors[0] },
        ...(limits ? { markLine: { symbol: 'none', silent: true, label: limitLabel, data: iLines } } : {}),
      },
      {
        name: 'MR', type: 'line', xAxisIndex: 1, yAxisIndex: 1,
        data: projection.mrData, connectNulls: false, showSymbol, symbol: 'circle', symbolSize: 4,
        lineStyle: { color: colors.seriesColors[1], width: 1.2 },
        itemStyle: { color: colors.seriesColors[1] },
        ...(limits ? { markLine: { symbol: 'none', silent: true, label: limitLabel, data: mrLines } } : {}),
      },
      {
        name: 'I 超限', type: 'scatter', xAxisIndex: 0, yAxisIndex: 0,
        data: projection.iViolationData, symbol: 'diamond', symbolSize: 7, z: 5,
        itemStyle: { color: colors.errorColor },
      },
      {
        name: 'MR 超限', type: 'scatter', xAxisIndex: 1, yAxisIndex: 1,
        data: projection.mrViolationData, symbol: 'diamond', symbolSize: 7, z: 5,
        itemStyle: { color: colors.errorColor },
      },
    ],
  }
}
