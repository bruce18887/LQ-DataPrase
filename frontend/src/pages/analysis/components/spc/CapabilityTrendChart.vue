<template>
  <div class="spc-capability-chart">
    <div
      ref="chartRef"
      class="spc-chart-canvas"
      data-testid="spc-capability-chart"
      role="img"
      aria-label="Cp/Cpk 能力趋势图"
    />
  </div>
</template>

<script setup lang="ts">
import { chartFontSize, fontFamily } from '../../../../theme/typography'
import type { SpcCapabilityResponse } from '../../../../types'
import { useChart } from '../../../../composables/useChart'
import { useEChartsTheme } from '../../../../utils/echarts-theme'
import { formatAxisValue } from '../../../../utils/chart-bar'
import { buildSpcChartToolbox } from '../../../../utils/chart-png'
import { buildCapabilityChartOption } from '../../spc/capabilityChartOption'

const props = defineProps<{ response: SpcCapabilityResponse }>()
const { colors, getBaseOption } = useEChartsTheme()

function buildOption() {
  return buildCapabilityChartOption(props.response, {
    colors: colors.value,
    base: getBaseOption.value,
    fontFamily: fontFamily.sans,
    micro: chartFontSize.micro,
    dense: chartFontSize.dense,
    toolbox: buildSpcChartToolbox,
    formatAxisValue,
  })
}

const { chartRef } = useChart(buildOption, [() => props.response])
void chartRef
</script>
