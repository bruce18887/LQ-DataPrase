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
</script>

<script setup lang="ts">
import { chartFontSize, fontFamily } from '../../../../theme/typography'
import { useChart } from '../../../../composables/useChart'
import { useEChartsTheme } from '../../../../utils/echarts-theme'
import { buildChartToolbox, formatAxisValue } from '../../../../utils/chart-bar'
import { imrChartModel } from '../../spc/spcModel'

const props = defineProps<{ response: SpcImrResponse }>()
const { colors, getBaseOption } = useEChartsTheme()

function buildOption() {
  const response = props.response
  const model = imrChartModel(response)
  const projection = buildImrChartProjection(response)
  const rowCategories = projection.categories
  const base = getBaseOption.value
  const limits = model.limits
  const violationReasons = new Map(
    model.violations.map((violation) => [`${violation.kind}:${violation.row_index}`, violation.reason]),
  )
  const limitLabel = {
    show: true,
    fontFamily: fontFamily.sans,
    fontSize: chartFontSize.micro,
    formatter: (params: any) => `${params.name} ${formatAxisValue(Number(params.value))}`,
  }
  const iLines = limits ? [
    { name: 'I UCL', yAxis: limits.i_ucl, lineStyle: { color: colors.value.errorColor, type: 'dashed' }, label: { ...limitLabel, color: colors.value.errorColor } },
    { name: 'I CL', yAxis: limits.i_cl, lineStyle: { color: colors.value.brandColor, type: 'dashed' }, label: { ...limitLabel, color: colors.value.brandColor } },
    { name: 'I LCL', yAxis: limits.i_lcl, lineStyle: { color: colors.value.errorColor, type: 'dashed' }, label: { ...limitLabel, color: colors.value.errorColor } },
  ] : []
  const mrLines = limits ? [
    { name: 'MR UCL', yAxis: limits.mr_ucl, lineStyle: { color: colors.value.errorColor, type: 'dashed' }, label: { ...limitLabel, color: colors.value.errorColor } },
    { name: 'MR CL', yAxis: limits.mr_cl, lineStyle: { color: colors.value.brandColor, type: 'dashed' }, label: { ...limitLabel, color: colors.value.brandColor } },
    { name: 'MR LCL', yAxis: limits.mr_lcl, lineStyle: { color: colors.value.errorColor, type: 'dashed' }, label: { ...limitLabel, color: colors.value.errorColor } },
  ] : []

  return {
    ...base,
    animation: false,
    legend: {
      ...base.legend,
      data: ['I', 'MR', 'I 超限', 'MR 超限'],
      top: 4,
      left: 'center',
      textStyle: { ...base.legend.textStyle, fontFamily: fontFamily.sans, fontSize: chartFontSize.dense },
    },
    tooltip: {
      ...base.tooltip,
      trigger: 'item',
      textStyle: { ...base.tooltip.textStyle, fontFamily: fontFamily.sans, fontSize: chartFontSize.dense },
      formatter: (params: any) => {
        const kind = params.seriesName?.startsWith('MR') ? 'MR' : 'I'
        const value = Array.isArray(params.value) ? params.value : params.data?.value
        const rowNumber = value ? rowCategories[Number(value[0])] : undefined
        const reason = rowNumber == null ? undefined : violationReasons.get(`${kind}:${rowNumber - 1}`)
        return `<strong>${kind}</strong><br/>` +
          `行号: ${rowNumber ?? '—'}<br/>` +
          `数值: ${value?.[1] == null ? 'N/A' : formatAxisValue(Number(value[1]))}<br/>` +
          `越限方向: ${reason ?? '正常'}`
      },
    },
    toolbox: buildChartToolbox({ name: `${response.param}_SPC_IMR`, right: 8, top: 4 }),
    grid: [
      { ...base.grid, top: 48, height: '38%', left: 64, right: 28 },
      { ...base.grid, top: '58%', height: '30%', left: 64, right: 28 },
    ],
    xAxis: [
      {
        ...base.xAxis, type: 'category', gridIndex: 0, data: rowCategories,
        axisLabel: { ...base.xAxis.axisLabel, show: false, fontFamily: fontFamily.sans, fontSize: chartFontSize.micro },
      },
      {
        ...base.xAxis, type: 'category', gridIndex: 1, data: rowCategories,
        name: '原始行号', nameLocation: 'middle', nameGap: 28,
        axisLabel: { ...base.xAxis.axisLabel, fontFamily: fontFamily.sans, fontSize: chartFontSize.micro },
        nameTextStyle: { ...base.xAxis.nameTextStyle, fontFamily: fontFamily.sans, fontSize: chartFontSize.dense },
      },
    ],
    yAxis: [
      {
        ...base.yAxis, type: 'value', gridIndex: 0, name: '单值', nameLocation: 'middle', nameGap: 38,
        axisLabel: { ...base.yAxis.axisLabel, formatter: formatAxisValue, fontFamily: fontFamily.sans, fontSize: chartFontSize.micro },
        nameTextStyle: { ...base.yAxis.nameTextStyle, fontFamily: fontFamily.sans, fontSize: chartFontSize.dense },
      },
      {
        ...base.yAxis, type: 'value', gridIndex: 1, name: '移动极差', nameLocation: 'middle', nameGap: 42,
        axisLabel: { ...base.yAxis.axisLabel, formatter: formatAxisValue, fontFamily: fontFamily.sans, fontSize: chartFontSize.micro },
        nameTextStyle: { ...base.yAxis.nameTextStyle, fontFamily: fontFamily.sans, fontSize: chartFontSize.dense },
      },
    ],
    series: [
      {
        name: 'I', type: 'line', xAxisIndex: 0, yAxisIndex: 0,
        data: projection.iData, connectNulls: false, symbol: 'circle', symbolSize: 4,
        lineStyle: { color: colors.value.seriesColors[0], width: 1.5 },
        itemStyle: { color: colors.value.seriesColors[0] },
        ...(limits ? { markLine: { symbol: 'none', label: limitLabel, data: iLines } } : {}),
      },
      {
        name: 'MR', type: 'line', xAxisIndex: 1, yAxisIndex: 1,
        data: projection.mrData, connectNulls: false, symbol: 'circle', symbolSize: 4,
        lineStyle: { color: colors.value.seriesColors[1], width: 1.5 },
        itemStyle: { color: colors.value.seriesColors[1] },
        ...(limits ? { markLine: { symbol: 'none', label: limitLabel, data: mrLines } } : {}),
      },
      {
        name: 'I 超限', type: 'scatter', xAxisIndex: 0, yAxisIndex: 0,
        data: projection.iViolationData, symbol: 'diamond', symbolSize: 9, z: 5,
        itemStyle: { color: colors.value.errorColor },
      },
      {
        name: 'MR 超限', type: 'scatter', xAxisIndex: 1, yAxisIndex: 1,
        data: projection.mrViolationData, symbol: 'diamond', symbolSize: 9, z: 5,
        itemStyle: { color: colors.value.errorColor },
      },
    ],
  }
}

const { chartRef } = useChart(buildOption, [() => props.response])
void chartRef
</script>
