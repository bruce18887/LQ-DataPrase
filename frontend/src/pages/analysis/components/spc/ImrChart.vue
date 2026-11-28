<template>
  <div
    ref="chartRef"
    class="spc-imr-chart"
    data-testid="spc-imr-chart"
    role="img"
    aria-label="I-MR 控制图"
  />
</template>

<script lang="ts">
import type { SpcImrResponse } from '../../../../types'

export function buildImrChartProjection(response: SpcImrResponse) {
  const rows = [...new Set([
    ...response.points.map((point) => point.row_index),
    ...response.moving_ranges.map((point) => point.row_index),
    ...response.violations.map((violation) => violation.row_index),
  ])].sort((a, b) => a - b)
  const categories = rows.map((rowIndex) => rowIndex + 1)
  const indexByRow = new Map(rows.map((rowIndex, index) => [rowIndex, index]))
  const coord = (rowIndex: number, value: number): [number, number] => [indexByRow.get(rowIndex)!, value]

  return {
    categories,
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

export function calculateImrAxisBounds(values: readonly number[], controlLimits: readonly number[]) {
  let min = Infinity
  let max = -Infinity
  for (const value of [...values, ...controlLimits]) {
    if (!Number.isFinite(value)) continue
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null
  const range = max - min
  const padding = range > 0 ? range * 0.1 : Math.max(Math.abs(min) * 0.1, 1)
  return { min: min - padding, max: max + padding }
}

interface ImrChartTheme {
  colors: {
    errorColor: string
    brandColor: string
    seriesColors: readonly string[]
  }
  base: Record<string, any>
  fontFamily: string
  micro: number
  dense: number
  toolbox: (options: { name: string; right: number; top: number }) => Record<string, unknown>
  formatAxisValue: (value: number) => string
  formatImrTooltip: (
    params: any,
    rowCategories: readonly number[],
    violationReasons: ReadonlyMap<string, string>,
    formatValue: (value: number) => string,
  ) => string
}

function buildImrControlLines(
  prefix: 'I' | 'MR',
  values: readonly [number, number, number],
  colors: ImrChartTheme['colors'],
  limitLabel: Record<string, unknown>,
) {
  const groups: { value: number; suffixes: string[] }[] = []
  for (const [suffix, value] of [['UCL', values[0]], ['CL', values[1]], ['LCL', values[2]]] as const) {
    const group = groups.find((candidate) => candidate.value === value)
    if (group) group.suffixes.push(suffix)
    else groups.push({ value, suffixes: [suffix] })
  }
  return groups.map((group) => {
    const color = group.suffixes.includes('CL') ? colors.brandColor : colors.errorColor
    return {
      name: `${prefix} ${group.suffixes.join(' / ')}`, yAxis: group.value,
      lineStyle: { color, type: 'dashed' }, label: { ...limitLabel, color },
    }
  })
}

export function buildImrChartOption(response: SpcImrResponse, theme: ImrChartTheme) {
  const { colors, base, fontFamily, micro, dense, toolbox, formatAxisValue, formatImrTooltip } = theme
  const projection = buildImrChartProjection(response)
  const rowCategories = projection.categories
  const limits = response.limits
  const iBounds = calculateImrAxisBounds(
    [...projection.iData, ...projection.iViolationData].map((point) => point[1]),
    limits ? [limits.i_lcl, limits.i_cl, limits.i_ucl] : [],
  )
  const mrBounds = calculateImrAxisBounds(
    [...projection.mrData, ...projection.mrViolationData].map((point) => point[1]),
    limits ? [limits.mr_lcl, limits.mr_cl, limits.mr_ucl] : [],
  )
  const violationReasons = new Map(
    response.violations.map((violation) => [`${violation.kind}:${violation.row_index}`, violation.reason]),
  )
  const limitLabel = {
    show: true,
    position: 'insideEndTop',
    fontFamily,
    fontSize: micro,
    formatter: (params: any) => `${params.name} ${formatAxisValue(Number(params.value))}`,
  }
  const iLines = limits ? buildImrControlLines(
    'I', [limits.i_ucl, limits.i_cl, limits.i_lcl], colors, limitLabel,
  ) : []
  const mrLines = limits ? buildImrControlLines(
    'MR', [limits.mr_ucl, limits.mr_cl, limits.mr_lcl], colors, limitLabel,
  ) : []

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
      formatter: (params: any) => formatImrTooltip(params, rowCategories, violationReasons, formatAxisValue),
    },
    toolbox: toolbox({ name: `${response.param}_SPC_IMR`, right: 8, top: 4 }),
    grid: [
      { ...base.grid, top: 48, height: '38%', left: 64, right: 28 },
      { ...base.grid, top: '58%', height: '30%', left: 64, right: 28 },
    ],
    xAxis: [
      {
        ...base.xAxis, type: 'category', gridIndex: 0, data: rowCategories,
        axisLabel: { ...base.xAxis.axisLabel, show: false, fontFamily, fontSize: micro },
      },
      {
        ...base.xAxis, type: 'category', gridIndex: 1, data: rowCategories,
        name: '原始行号', nameLocation: 'middle', nameGap: 28,
        axisLabel: { ...base.xAxis.axisLabel, fontFamily, fontSize: micro },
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
        data: projection.iData, connectNulls: false, symbol: 'circle', symbolSize: 4,
        lineStyle: { color: colors.seriesColors[0], width: 1.5 },
        itemStyle: { color: colors.seriesColors[0] },
        ...(limits ? { markLine: { symbol: 'none', silent: true, label: limitLabel, data: iLines } } : {}),
      },
      {
        name: 'MR', type: 'line', xAxisIndex: 1, yAxisIndex: 1,
        data: projection.mrData, connectNulls: false, symbol: 'circle', symbolSize: 4,
        lineStyle: { color: colors.seriesColors[1], width: 1.5 },
        itemStyle: { color: colors.seriesColors[1] },
        ...(limits ? { markLine: { symbol: 'none', silent: true, label: limitLabel, data: mrLines } } : {}),
      },
      {
        name: 'I 超限', type: 'scatter', xAxisIndex: 0, yAxisIndex: 0,
        data: projection.iViolationData, symbol: 'diamond', symbolSize: 9, z: 5,
        itemStyle: { color: colors.errorColor },
      },
      {
        name: 'MR 超限', type: 'scatter', xAxisIndex: 1, yAxisIndex: 1,
        data: projection.mrViolationData, symbol: 'diamond', symbolSize: 9, z: 5,
        itemStyle: { color: colors.errorColor },
      },
    ],
  }
}
</script>

<script setup lang="ts">
import { chartFontSize, fontFamily } from '../../../../theme/typography'
import { useChart } from '../../../../composables/useChart'
import { useEChartsTheme } from '../../../../utils/echarts-theme'
import { buildChartToolbox, formatAxisValue } from '../../../../utils/chart-bar'
import { formatImrTooltip } from './spcPresentation'

const props = defineProps<{ response: SpcImrResponse }>()
const { colors, getBaseOption } = useEChartsTheme()

function buildOption() {
  return buildImrChartOption(props.response, {
    colors: colors.value,
    base: getBaseOption.value,
    fontFamily: fontFamily.sans,
    micro: chartFontSize.micro,
    dense: chartFontSize.dense,
    toolbox: buildChartToolbox,
    formatAxisValue,
    formatImrTooltip,
  })
}

const { chartRef } = useChart(buildOption, [() => props.response])
void chartRef
</script>
