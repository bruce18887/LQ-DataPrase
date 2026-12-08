<template>
  <div
    class="wafer-overview-mini"
    :class="{ 'is-dragging': dragging }"
    data-testid="wafer-overview-mini"
    @pointerdown.stop="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
  >
    <div ref="chartRef" class="wafer-overview-chart" />
  </div>
</template>

<script setup lang="ts">
/**
 * 晶圆图角落常驻的全局缩略图（概览 + 可拖动导航）。
 *
 * 主图（WaferMapPanel）在 inside dataZoom 后只剩局部，本组件用满窗小图补回
 * 「整片方位感」：小图叠一个视窗框，拖框 = 平移主图，点框外 = 以点击点居中。
 * 交互只做翻译：像素位移 → 百分比 → `windowFromDrag`/`centerWindowOn` →
 * emit `navigate`，主图用 dispatchAction 落 dataZoom（双轴各一发）。
 *
 * option 走与主图同一条 `buildWaferOption`，但刻意压成静态概览：
 * 无 dataZoom/toolbox/title/legend、die 固定 2px、坐标轴标签收起、grid 只留
 * 固定像素内边距（像素 rect 与 ECharts 由容器尺寸减 padding 后算出的坐标区
 * 完全一致，视窗框据此换算）。点数 >2 万时给 die 系列开 scatter large
 * （该模式不支持 label 与逐点样式；param 着色走 visualMap，故有 visualMap
 * 时不开 large，保住颜色语义）。
 */
import { onUnmounted, ref, watch } from 'vue'

import { useChart } from '../../../composables/useChart'
import { useEChartsTheme } from '../../../utils/echarts-theme'
import { buildWaferOption, type WaferZoomWindow } from '../composables/wafer-option'
import {
  centerWindowOn, rectFromWindow, windowFromDrag, type MiniGrid,
} from '../composables/wafer-overview'

const props = defineProps<{
  data: any
  colorBy: string
  window: WaferZoomWindow
}>()

const emit = defineEmits<{ (e: 'navigate', win: WaferZoomWindow): void }>()

const { colors, isDark } = useEChartsTheme()

const FULL_WINDOW: WaferZoomWindow = { xStart: 0, xEnd: 100, yStart: 0, yEnd: 100 }
/** 缩略图 grid 的固定像素内边距（option 与 rect 换算共用同一个值） */
const MINI_PAD = 6
const HEAVY_POINTS = 20_000

function gridRect(): MiniGrid {
  const el = chartRef.value
  const w = el?.clientWidth ?? 0
  const h = el?.clientHeight ?? 0
  return {
    left: MINI_PAD,
    top: MINI_PAD,
    width: Math.max(1, w - MINI_PAD * 2),
    height: Math.max(1, h - MINI_PAD * 2),
  }
}

function graphicElement() {
  const r = rectFromWindow(props.window, gridRect())
  return {
    type: 'rect',
    id: 'wafer-overview-rect',
    silent: true,
    z: 100,
    shape: { x: r.left, y: r.top, width: r.width, height: r.height },
    style: {
      fill: colors.value.brandColorSoft,
      stroke: colors.value.brandColor,
      lineWidth: 1.5,
    },
  }
}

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
    diePx: 2,
    showBinLabels: false,
  })
  const option: any = { ...res.option }
  option.dataZoom = []
  delete option.toolbox
  delete option.title
  delete option.legend
  option.tooltip = { show: false }
  // grid 用像素 padding：ECharts 的坐标区 = 容器尺寸减 padding，与 gridRect() 同源
  option.grid = { left: MINI_PAD, top: MINI_PAD, right: MINI_PAD, bottom: MINI_PAD }
  const bareAxis = (axis: any) => ({
    ...axis, name: '', axisLabel: { show: false }, axisLine: { show: false },
    axisTick: { show: false }, splitLine: { show: false },
  })
  option.xAxis = bareAxis(option.xAxis)
  option.yAxis = bareAxis(option.yAxis)
  const heavy = (props.data?.points?.length ?? 0) > HEAVY_POINTS
  if (heavy && !option.visualMap) {
    const ids = new Set(res.dieSeriesIds)
    option.series = option.series.map((s: any) => (
      ids.has(s.id) ? { ...s, large: true, largeThreshold: 2000 } : s
    ))
  }
  option.graphic = [graphicElement()]
  return option
}

const { chartRef, chartInstance } = useChart(
  buildOption,
  [() => props.data, () => props.colorBy],
  'chartRef',
  () => 'canvas',
)

// ── 视窗框跟随主图 dataZoom（与主图同频，按帧合并）──
let graphicRaf: number | null = null

function syncGraphic() {
  if (graphicRaf != null) return
  graphicRaf = requestAnimationFrame(() => {
    graphicRaf = null
    const chart = chartInstance.value
    if (!chart) return
    chart.setOption({ graphic: [graphicElement()] } as any)
  })
}

watch(
  () => [props.window.xStart, props.window.xEnd, props.window.yStart, props.window.yEnd],
  syncGraphic,
)
watch(chartInstance, (chart) => { if (chart) syncGraphic() })

// 容器尺寸变化（卡片高度滑杆/自适应）后像素 rect 会失效，重算一次
let resizeObserver: ResizeObserver | null = null
watch(chartRef, (el) => {
  resizeObserver?.disconnect()
  resizeObserver = null
  if (!el || typeof ResizeObserver === 'undefined') return
  resizeObserver = new ResizeObserver(() => syncGraphic())
  resizeObserver.observe(el)
})

// ── 指针交互：框内拖动平移，框外单击居中 ──
interface DragState {
  pointerId: number
  startX: number
  startY: number
  base: WaferZoomWindow
  inside: boolean
  moved: boolean
}
let drag: DragState | null = null
let dragRaf: number | null = null
let pendingDelta: { dx: number; dy: number } | null = null
const dragging = ref(false)

function pctInBounds(v: number): number {
  return Math.min(100, Math.max(0, v))
}

/** 指针相对图表容器的本地像素坐标（与 gridRect 同一坐标系） */
function localPoint(e: PointerEvent): { x: number; y: number } {
  const el = chartRef.value
  if (!el) return { x: 0, y: 0 }
  const rect = el.getBoundingClientRect()
  return { x: e.clientX - rect.left, y: e.clientY - rect.top }
}

function onPointerDown(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement | null
  const r = rectFromWindow(props.window, gridRect())
  const p = localPoint(e)
  const inside = p.x >= r.left && p.x <= r.left + r.width
    && p.y >= r.top && p.y <= r.top + r.height
  drag = {
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    base: { ...props.window },
    inside,
    moved: false,
  }
  dragging.value = inside
  try { el?.setPointerCapture?.(e.pointerId) } catch { /* 指针已释放 */ }
}

function scheduleDragNavigate(dx: number, dy: number) {
  pendingDelta = { dx, dy }
  if (dragRaf != null) return
  dragRaf = requestAnimationFrame(() => {
    dragRaf = null
    const d = pendingDelta
    pendingDelta = null
    if (!drag || !d) return
    const g = gridRect()
    emit('navigate', windowFromDrag(
      drag.base,
      (d.dx / g.width) * 100,
      // 屏幕向下 = 轴百分比减小（与 rectFromWindow 的 y 反相同一口径）
      -(d.dy / g.height) * 100,
    ))
  })
}

function onPointerMove(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.pointerId) return
  const dx = e.clientX - drag.startX
  const dy = e.clientY - drag.startY
  if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true
  if (drag.inside && drag.moved) scheduleDragNavigate(dx, dy)
}

function onPointerUp(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.pointerId) return
  const current = drag
  drag = null
  dragging.value = false
  if (dragRaf != null) { cancelAnimationFrame(dragRaf); dragRaf = null }
  pendingDelta = null
  try {
    (e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId)
  } catch { /* 指针已释放 */ }
  if (current.inside || current.moved) return
  // 框外单击：以点击点为新中心（跨度不变）
  const p = localPoint(e)
  const g = gridRect()
  const xPct = pctInBounds(((p.x - g.left) / g.width) * 100)
  const yPct = pctInBounds(100 - ((p.y - g.top) / g.height) * 100)
  emit('navigate', centerWindowOn(xPct, yPct, current.base))
}

onUnmounted(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  if (graphicRaf != null) { cancelAnimationFrame(graphicRaf); graphicRaf = null }
  if (dragRaf != null) { cancelAnimationFrame(dragRaf); dragRaf = null }
})
</script>

<style scoped>
/* 常驻缩略图：图表卡右下角；底色/边框只走 token（dark/light 双主题）。
   卡片窄于 900px 时隐藏——父级图表容器声明了 container-type（见 WaferMapPanel）。 */
.wafer-overview-mini {
  position: absolute;
  right: 8px;
  bottom: 8px;
  width: 180px;
  height: clamp(120px, 30%, 180px);
  z-index: 5;
  cursor: crosshair;
  background: var(--bg-3);
  border: 1px solid var(--border-2);
  border-radius: 6px;
  overflow: hidden;
  touch-action: none;
  user-select: none;
}
.wafer-overview-mini.is-dragging {
  cursor: grabbing;
}
.wafer-overview-chart {
  width: 100%;
  height: 100%;
}
@container (max-width: 899px) {
  .wafer-overview-mini {
    display: none;
  }
}
</style>
