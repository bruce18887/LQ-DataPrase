import type { SpcCapabilityResponse } from '../../../types'
import { capabilityChartModel } from './spcModel'
import { capabilityTooltipHtml } from '../components/spc/spcPresentation'

interface CapabilityChartTheme {
  colors: {
    errorColor: string
    warnColor: string
    seriesColors: readonly string[]
  }
  base: Record<string, any>
  fontFamily: string
  micro: number
  dense: number
  toolbox: (options: { name: string; right: number; top: number }) => Record<string, unknown>
  formatAxisValue: (value: number) => string
}

export function buildCapabilityChartOption(
  response: SpcCapabilityResponse,
  theme: CapabilityChartTheme,
): Record<string, any> {
  const { colors, base, fontFamily, micro, dense, toolbox, formatAxisValue } = theme
  const model = capabilityChartModel(response)
  const finiteMetrics = [...model.cp, ...model.cpk]
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const rawMin = Math.min(0, ...finiteMetrics)
  const rawMax = Math.max(0, ...finiteMetrics, model.threshold)
  const axisMin = rawMin < 0 ? rawMin - (rawMax - rawMin) * 0.05 : 0
  const lowCpkPoints = response.points
    .filter((point) => point.below_threshold && typeof point.cpk === 'number' && Number.isFinite(point.cpk))
    .map((point) => ({
      value: [point.bucket_index + 1, point.cpk],
      point,
    }))
  const tailMarkLine = model.tailCategories.length > 0 ? {
    symbol: 'none',
    silent: true,
    lineStyle: { color: colors.warnColor, width: 1, type: 'dashed', opacity: 0.9 },
    label: {
      show: true,
      position: 'insideEndTop',
      formatter: '尾组',
      color: colors.warnColor,
      fontFamily,
      fontSize: micro,
    },
    data: model.tailCategories.map((category) => ({ xAxis: category })),
  } : null

  return {
    ...base,
    animation: false,
    legend: {
      ...base.legend,
      data: ['Cp', 'Cpk', 'B 阈值', '低 Cpk 点'],
      top: 8,
      left: 'center',
      textStyle: { ...base.legend.textStyle, fontFamily, fontSize: dense },
    },
    tooltip: {
      ...base.tooltip,
      trigger: 'item',
      textStyle: { ...base.tooltip.textStyle, fontFamily, fontSize: dense },
      formatter: (params: any) => {
        const point = params.data?.point ?? response.points[params.dataIndex]
        return point ? capabilityTooltipHtml(point) : ''
      },
    },
    toolbox: toolbox({ name: `${response.meta.param}_SPC能力趋势`, right: 8, top: 8 }),
    grid: { ...base.grid, top: 48, left: 64, right: 96, bottom: 52 },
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
        fontFamily,
        fontSize: micro,
      },
      nameTextStyle: { ...base.xAxis.nameTextStyle, fontFamily, fontSize: dense },
    },
    yAxis: {
      ...base.yAxis,
      type: 'value',
      min: axisMin,
      name: '能力指数',
      nameLocation: 'middle',
      nameGap: 42,
      axisLabel: {
        ...base.yAxis.axisLabel,
        formatter: formatAxisValue,
        fontFamily,
        fontSize: micro,
      },
      nameTextStyle: { ...base.yAxis.nameTextStyle, fontFamily, fontSize: dense },
    },
    series: [
      {
        name: 'Cp', type: 'line', data: model.cp, connectNulls: false,
        symbol: 'circle', symbolSize: 5,
        lineStyle: { color: colors.seriesColors[0], width: 2, type: 'solid' },
        itemStyle: { color: colors.seriesColors[0] },
      },
      {
        name: 'Cpk', type: 'line', data: model.cpk, connectNulls: false,
        symbol: 'circle', symbolSize: 5,
        lineStyle: { color: colors.seriesColors[1], width: 2, type: 'dashed' },
        itemStyle: { color: colors.seriesColors[1] },
        ...(tailMarkLine ? { markLine: tailMarkLine } : {}),
      },
      {
        name: 'B 阈值', type: 'line',
        data: model.categories.map(() => model.threshold),
        symbol: 'none', silent: true,
        lineStyle: { color: colors.warnColor, width: 1.5, type: 'dashed' },
        endLabel: {
          show: true,
          distance: 4,
          color: colors.warnColor,
          fontFamily,
          fontSize: micro,
          formatter: () => `B 阈值 ${formatAxisValue(model.threshold)}`,
        },
      },
      {
        name: '低 Cpk 点', type: 'scatter', data: lowCpkPoints,
        symbol: 'circle', symbolSize: 7, z: 3,
        itemStyle: { color: colors.errorColor },
      },
    ],
  }
}
