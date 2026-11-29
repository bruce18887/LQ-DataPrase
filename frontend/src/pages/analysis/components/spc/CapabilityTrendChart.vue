<template>
  <div class="spc-capability-chart">
    <div class="spc-chart-note">现行总体 σ 口径（ddof=0）</div>
    <div
      ref="chartRef"
      class="spc-chart-canvas"
      data-testid="spc-capability-chart"
      role="img"
      aria-label="Cp/Cpk 能力趋势图"
    />
  </div>
</template>

<script lang="ts">
import type { SpcCapabilityPoint } from '../../../../types'

function capabilityMetric(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : 'N/A'
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]!)
}

export function capabilityTooltipHtml(point: SpcCapabilityPoint): string {
  const rowRange = `${point.row_start + 1}–${point.row_end + 1}`
  const serialRange = `${point.serial_start ?? '—'}–${point.serial_end ?? '—'}`
  return `<strong>第 ${point.bucket_index + 1} 桶</strong><br/>` +
    `行范围: ${rowRange}<br/>` +
    `Serial 范围: ${escapeHtml(serialRange)}<br/>` +
    `总数: ${point.total_n}<br/>` +
    `有效数: ${point.valid_n}<br/>` +
    `Mean: ${capabilityMetric(point.mean)}<br/>` +
    `STD: ${capabilityMetric(point.std)}<br/>` +
    `Cp: ${capabilityMetric(point.cp)}<br/>` +
    `Cpk: ${capabilityMetric(point.cpk)}`
}
</script>

<script setup lang="ts">
import { chartFontSize, fontFamily } from '../../../../theme/typography'
import type { SpcCapabilityResponse } from '../../../../types'
import { useChart } from '../../../../composables/useChart'
import { useEChartsTheme } from '../../../../utils/echarts-theme'
import { formatAxisValue } from '../../../../utils/chart-bar'
import { buildSpcChartToolbox } from '../../../../utils/chart-png'
import { capabilityChartModel } from '../../spc/spcModel'

const props = defineProps<{ response: SpcCapabilityResponse }>()
const { colors, getBaseOption } = useEChartsTheme()

function buildOption() {
  const response = props.response
  const model = capabilityChartModel(response)
  const base = getBaseOption.value
  const pointByBucket = new Map(response.points.map((point) => [point.bucket_index + 1, point]))
  const tailData = model.tailCategories.flatMap((category) => {
    const point = pointByBucket.get(category)
    return point ? [{ value: [category, point.cpk], point }] : []
  })
  const lowCpkPoints = response.points
    .filter((point) => point.below_threshold && Number.isFinite(point.cpk))
    .map((point) => ({
      coord: [point.bucket_index + 1, point.cpk],
      point,
      symbol: 'circle',
      symbolSize: 10,
      itemStyle: { color: colors.value.errorColor },
      label: {
        show: true,
        formatter: '低 Cpk',
        color: colors.value.errorColor,
        fontSize: chartFontSize.micro,
        fontFamily: fontFamily.sans,
      },
    }))

  return {
    ...base,
    animation: false,
    legend: {
      ...base.legend,
      data: ['Cp', 'Cpk', 'B 阈值', '尾组'],
      top: 8,
      left: 'center',
      textStyle: { ...base.legend.textStyle, fontFamily: fontFamily.sans, fontSize: chartFontSize.dense },
    },
    tooltip: {
      ...base.tooltip,
      trigger: 'item',
      textStyle: { ...base.tooltip.textStyle, fontFamily: fontFamily.sans, fontSize: chartFontSize.dense },
      formatter: (params: any) => {
        const point = params.data?.point ?? response.points[params.dataIndex]
        return point ? capabilityTooltipHtml(point) : ''
      },
    },
    toolbox: buildSpcChartToolbox({ name: `${response.meta.param}_SPC能力趋势`, right: 8, top: 8 }),
    grid: { ...base.grid, top: 56, left: 64, right: 28, bottom: 52 },
    xAxis: {
      ...base.xAxis,
      type: 'category',
      data: model.categories,
      name: '分桶',
      nameLocation: 'middle',
      nameGap: 30,
      axisLabel: {
        ...base.xAxis.axisLabel,
        formatter: (value: number | string) => formatAxisValue(Number(value)),
        fontFamily: fontFamily.sans,
        fontSize: chartFontSize.micro,
      },
      nameTextStyle: { ...base.xAxis.nameTextStyle, fontFamily: fontFamily.sans, fontSize: chartFontSize.dense },
    },
    yAxis: {
      ...base.yAxis,
      type: 'value',
      name: '能力指数',
      nameLocation: 'middle',
      nameGap: 42,
      axisLabel: {
        ...base.yAxis.axisLabel,
        formatter: formatAxisValue,
        fontFamily: fontFamily.sans,
        fontSize: chartFontSize.micro,
      },
      nameTextStyle: { ...base.yAxis.nameTextStyle, fontFamily: fontFamily.sans, fontSize: chartFontSize.dense },
    },
    series: [
      {
        name: 'Cp', type: 'line', data: model.cp, connectNulls: false,
        symbol: 'circle', symbolSize: 6,
        lineStyle: { color: colors.value.seriesColors[0], width: 2, type: 'solid' },
        itemStyle: { color: colors.value.seriesColors[0] },
      },
      {
        name: 'Cpk', type: 'line', data: model.cpk, connectNulls: false,
        symbol: 'circle', symbolSize: 7,
        lineStyle: { color: colors.value.seriesColors[1], width: 2, type: 'dashed' },
        itemStyle: { color: colors.value.seriesColors[1] },
        markPoint: { data: lowCpkPoints },
      },
      {
        name: 'B 阈值', type: 'line',
        data: model.categories.map(() => model.threshold),
        symbol: 'none', silent: true,
        lineStyle: { color: colors.value.warnColor, width: 1.5, type: 'dashed' },
      },
      {
        name: '尾组', type: 'scatter', data: tailData,
        symbol: 'diamond', symbolSize: 11, z: 3,
        itemStyle: { color: colors.value.warnColor },
      },
    ],
  }
}

const { chartRef } = useChart(buildOption, [() => props.response])
void chartRef
</script>
