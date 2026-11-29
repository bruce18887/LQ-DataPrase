<template>
  <div
    ref="chartRef"
    class="spc-imr-chart"
    data-testid="spc-imr-chart"
    role="img"
    aria-label="I-MR 控制图"
  />
</template>

<script setup lang="ts">
import { chartFontSize, fontFamily } from '../../../../theme/typography'
import type { SpcImrResponse } from '../../../../types'
import { useChart } from '../../../../composables/useChart'
import { useEChartsTheme } from '../../../../utils/echarts-theme'
import { formatAxisValue } from '../../../../utils/chart-bar'
import { buildSpcChartToolbox } from '../../../../utils/chart-png'
import { buildImrChartOption } from '../../spc/imrChartOption'
import { formatImrTooltip, formatSpcMetric } from './spcPresentation'

const props = defineProps<{ response: SpcImrResponse }>()
const { colors, getBaseOption } = useEChartsTheme()

function buildOption() {
  return buildImrChartOption(props.response, {
    colors: {
      ...colors.value,
      backgroundColor: colors.value.tooltipBg,
    },
    base: getBaseOption.value,
    fontFamily: fontFamily.sans,
    micro: chartFontSize.micro,
    dense: chartFontSize.dense,
    toolbox: buildSpcChartToolbox,
    formatAxisValue,
    formatTooltipValue: formatSpcMetric,
    formatImrTooltip,
  })
}

const { chartRef } = useChart(buildOption, [() => props.response])
void chartRef
</script>
