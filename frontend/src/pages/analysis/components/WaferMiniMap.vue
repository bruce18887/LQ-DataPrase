<template>
  <div class="wafer-mini" data-testid="wafer-mini-map">
    <div class="wafer-mini-title" :title="title">{{ title }}</div>
    <div ref="chartRef" class="wafer-mini-chart" :style="{ height: `${height}px` }" />
    <div v-if="note" class="wafer-mini-note">{{ note }}</div>
  </div>
</template>

<script setup lang="ts">
/**
 * 多图模式里的单片晶圆图（静态视图）。
 *
 * 与单图面板同一条 option 构建（`buildWaferOption`），但刻意关掉交互与标注：
 * - 不挂 dataZoom —— 一排小图里滚轮缩放会抢页面滚动；
 * - 不挂工具箱 —— 缩放/还原按钮在小图上只占位；
 * - 方块固定 8px、不写 Bin 号（`showBinLabels: false`，该尺寸下必然糊）。
 * 图内大标题「Wafer Map」去掉（文件名已在上方），保留 Total/Yield 副标题。
 */
import { computed } from 'vue'

import { useChart } from '../../../composables/useChart'
import { useEChartsTheme } from '../../../utils/echarts-theme'
import { formatDedupeNote } from '../../../utils/dedupe'
import { buildWaferOption, type WaferZoomWindow } from '../composables/wafer-option'

const props = withDefaults(defineProps<{
  data: any
  title: string
  colorBy: string
  height?: number
}>(), {
  height: 320,
})

const { colors, isDark } = useEChartsTheme()

// CP 重测去重提示与单图同口径（applied 且读数完整才渲染）
const note = computed(() => formatDedupeNote(props.data?.dedupe))

/** 静态视图的「窗口」：全范围（dataZoom 随后被清空，这里只是构建入参的合法形状）。 */
const FULL_WINDOW: WaferZoomWindow = { xStart: 0, xEnd: 100, yStart: 0, yEnd: 100 }

function buildOption() {
  const res = buildWaferOption({
    data: props.data,
    colorBy: props.colorBy,
    zoneMode: false,
    showEdge: true,
    isDark: isDark.value,
    paramScale: null,
    param: '',
    colors: colors.value,
    zoom: FULL_WINDOW,
    diePx: 8,
    showBinLabels: false,
  })
  const option: any = { ...res.option }
  option.dataZoom = []
  delete option.toolbox
  if (option.title) option.title = { ...option.title, text: '' }
  // 大标题清空后标题带只剩副标题（Total/Yield）：网格顶部从 60 收到 48
  // （副标题底边约 42，留 6px），再往下收就让密集坐标的顶行 die 压住副标题
  if (option.grid) option.grid = { ...option.grid, top: 48 }
  return option
}

useChart(buildOption, [() => props.data, () => props.colorBy], 'chartRef', () => 'canvas')
</script>

<style scoped>
.wafer-mini {
  min-width: 0;
  padding: 8px;
  background: var(--bg-3);
  border: 1px solid var(--border-2);
  border-radius: 6px;
}
.wafer-mini-title {
  font-size: var(--p-fs-dense);
  color: var(--text);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wafer-mini-chart {
  width: 100%;
}
.wafer-mini-note {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}
</style>
