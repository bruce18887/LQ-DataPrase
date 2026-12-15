<script setup lang="ts">
import { computed } from 'vue'
import { useChart } from '../../../composables/useChart'
import { useEChartsTheme } from '../../../utils/echarts-theme'
import { buildItemOption, overlayFromKeys } from '../weightChartOption'
import type { OverlaySeries } from '../weightChartOption'
import type { GroupNames, WeightItemDto } from '../weightWorkspaceTypes'
import WeightDrilldownPicker from './WeightDrilldownPicker.vue'

const props = defineProps<{
  item: WeightItemDto
  itemIndex: number
  mode: 'single' | 'compare'
  showMean: boolean
  showLegend: boolean
  visibleSlots: number[]
  overlayKeys: string[]
  groupNames: GroupNames
}>()
const emit = defineEmits<{ (e: 'update:overlay-keys', value: string[]): void }>()
// useEChartsTheme() 只返回 { isDark, colors, getBaseOption }：取色一律走 colors.value.*（lessons R7②）。
const { colors, isDark } = useEChartsTheme()

/** 单组且系列 ≤4 才画原始线；>4 与双组都只画均值（下钻叠加另算）。 */
const showRawLines = computed(() => props.mode === 'single' && props.item.series.length <= 4)
const overlays = computed<OverlaySeries[]>(() => overlayFromKeys(props.item, props.overlayKeys))
const flipBadge = computed(() => {
  if (props.mode === 'compare') {
    const f = props.item.groups['1'].flip ?? props.item.groups['2'].flip
    return f ? `flip@${f.index}` : ''
  }
  return props.item.combined.flip ? `flip@${props.item.combined.flip.index}` : ''
})
/** 画出的条数（卡头与 `data-series` 都用它）：槽位开关只关原始线，不动叠加。 */
const drawnCount = computed(() => {
  if (showRawLines.value) return props.visibleSlots.filter((i) => i < props.item.series.length).length
  return overlays.value.length
})
const color = computed(() => colors.value.seriesColors[0])
const metaText = computed(() =>
  `${drawnCount.value}/${props.item.series.length} 系列 · ${props.item.width} Code`)

const buildOption = () => buildItemOption(props.item, {
  mode: props.mode,
  // 系列 >4 / 双组时原始线不画，均值恒显示（否则图上只剩轴）。
  showMean: props.mode === 'single' && !showRawLines.value ? true : props.showMean,
  showLegend: props.showLegend,
  visibleSlots: props.visibleSlots,
  showRawLines: showRawLines.value,
  overlays: overlays.value,
  groupNames: props.groupNames,
  colors: colors.value.seriesColors,
  meanColor: colors.value.textColor,
  textColor: colors.value.textColor,
  labelColor: colors.value.titleColor,
  axisLineColor: colors.value.axisLineColor,
  splitLineColor: colors.value.splitLineColor,
  titleText: props.item.name,
  itemColor: colors.value.seriesColors[0],
})
const { chartRef } = useChart(buildOption, [
  () => props.item, () => props.mode, () => props.showMean, () => props.showLegend,
  () => props.visibleSlots, () => props.overlayKeys, () => props.groupNames, isDark,
])
void chartRef // bound to <div ref="chartRef"> in template
</script>

<template>
  <article
    class="weight-chart-card"
    data-testid="weight-chart"
    :data-group="item.name"
    :data-item-index="itemIndex"
    :data-mode="mode"
    :data-legend="showLegend ? 'on' : 'off'"
    :data-series="`${drawnCount}/${item.series.length}`"
  >
    <header class="weight-chart-head">
      <span class="group-dot" :style="{ backgroundColor: color }" aria-hidden="true" />
      <span class="group-name" :title="item.name">{{ item.name }}</span>
      <span v-if="item.unit" class="group-unit">{{ item.unit }}</span>
      <span class="group-meta">{{ metaText }}</span>
      <span v-if="flipBadge" class="flip-badge">{{ flipBadge }}</span>
    </header>
    <WeightDrilldownPicker
      v-if="!showRawLines"
      :item="item"
      :selected="overlayKeys"
      @update:selected="emit('update:overlay-keys', $event)"
    />
    <div ref="chartRef" class="weight-chart-body" />
  </article>
</template>

<style scoped>
.weight-chart-card {
  min-width: 0;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
  transition: box-shadow 0.2s ease, border-color 0.2s ease;
}

.weight-chart-card:hover {
  border-color: var(--border-2);
  box-shadow: var(--shadow-md);
}

.weight-chart-head {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 12px;
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
  border-bottom: 1px solid var(--border);
}

.group-dot {
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 2px;
}

.group-name {
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--p-fs-dense);
  font-weight: 700;
  color: var(--text);
}

.group-unit {
  flex: 0 0 auto;
  color: var(--text-3);
  font-size: var(--p-fs-micro);
}

.group-meta {
  margin-left: auto;
  flex: 0 0 auto;
  white-space: nowrap;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

.flip-badge {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  height: 17px;
  padding: 0 6px;
  border: 1px solid color-mix(in srgb, var(--brand) 30%, transparent);
  border-radius: var(--p-radius-full);
  background: color-mix(in srgb, var(--brand) 11%, transparent);
  color: var(--brand);
  font-size: var(--p-fs-micro);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.weight-chart-body {
  width: 100%;
  height: 300px;
  padding: 4px 4px 0;
}
</style>
