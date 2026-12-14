<template>
  <div
    class="wafer-overview-mini"
    :class="{ 'is-dragging': dragging }"
    data-testid="wafer-overview-mini"
    @pointerdown.stop="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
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
 * 完全一致，视窗框据此换算）。缩略图**固定 Pass/Fail 回落色**，与主图的
 * param/分区着色刻意不同：`paramScale: null` ⇒ `buildWaferOption` 不会产出
 * visualMap（它只挂在 `colorBy === 'param' && paramScale`）。因此点数 >2 万时
 * 只需按点数给 die 系列开 scatter large（该模式不支持 label 与逐点样式；缩略图
 * 本来就不写 label，颜色也不依赖 visualMap）。
 */
import { onUnmounted, ref, watch } from 'vue'

import { useChart } from '../../../composables/useChart'
import { useEChartsTheme } from '../../../utils/echarts-theme'
import { buildWaferOption, type WaferZoomWindow } from '../composables/wafer-option'
import {
  centerWindowOn, dragDeltaPct, pixelToAxisPct, rectFromWindow, windowFromDrag,
  type MiniGrid,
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
/**
 * 视窗框填充透明度：token 里的 `brandColorSoft` 是 45%，满窗时相当于给整片 die
 * 蒙一层品牌色、盖住 Pass/Fail 色相；缩略图以「读 die 颜色」为主，故降到 15%
 * 只留方位提示（边框仍用 `brandColor` 原值，框线不受影响）。ECharts 不解析
 * CSS `color-mix()`，所以在组件内把品牌色 hex 转成 rgba。
 */
const VIEW_FILL_ALPHA = 0.15

function viewFill(): string {
  const hex = colors.value.brandColor
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return colors.value.brandColorSoft
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${VIEW_FILL_ALPHA})`
}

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
      fill: viewFill(),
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
  // 缩略图固定 Pass/Fail 回落色（paramScale 恒为 null ⇒ 不会产出 visualMap），
  // 所以 heavy 只看点数：大点量走 scatter large，颜色语义不受影响。
  const heavy = (props.data?.points?.length ?? 0) > HEAVY_POINTS
  if (heavy) {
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

/** 释放指针捕获（容器已卸载/指针已释放时静默跳过） */
function releasePointer(e: PointerEvent) {
  try {
    (e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId)
  } catch { /* 指针已释放 */ }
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

/** 把挂起的位移落地一次（rAF 合并的唯一出口；收尾时也直接调用） */
function flushPendingDrag() {
  const d = pendingDelta
  pendingDelta = null
  if (!drag || !d) return
  const { dxPct, dyPct } = dragDeltaPct(d.dx, d.dy, gridRect())
  emit('navigate', windowFromDrag(drag.base, dxPct, dyPct))
}

function scheduleDragNavigate(dx: number, dy: number) {
  pendingDelta = { dx, dy }
  if (dragRaf != null) return
  dragRaf = requestAnimationFrame(() => {
    dragRaf = null
    flushPendingDrag()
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
  if (dragRaf != null) { cancelAnimationFrame(dragRaf); dragRaf = null }
  // 收尾帧：最后一次 move 的位移可能还压在 pendingDelta 里（rAF 尚未执行），
  // 先落地再结束——否则拖动会停在上一帧，松手瞬间视窗框「回退一点」
  if (current.inside && current.moved) flushPendingDrag()
  else pendingDelta = null
  drag = null
  dragging.value = false
  releasePointer(e)
  if (current.inside || current.moved) return
  // 框外单击：以点击点为新中心（跨度不变）
  const p = localPoint(e)
  const { xPct, yPct } = pixelToAxisPct(p.x, p.y, gridRect())
  emit('navigate', centerWindowOn(xPct, yPct, current.base))
}

/**
 * pointercancel：系统接管指针（触控手势 / 窗口失焦）。与 pointerup 分成两条
 * 路径——取消不是用户确认的落点，只结束拖动，不做「框外点击居中」判定。
 */
function onPointerCancel(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.pointerId) return
  drag = null
  dragging.value = false
  if (dragRaf != null) { cancelAnimationFrame(dragRaf); dragRaf = null }
  pendingDelta = null
  releasePointer(e)
}

onUnmounted(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  if (graphicRaf != null) { cancelAnimationFrame(graphicRaf); graphicRaf = null }
  if (dragRaf != null) { cancelAnimationFrame(dragRaf); dragRaf = null }
})
</script>

<style scoped>
/* 常驻缩略图：图表卡右下角，但让出主图底部的图例行（legend bottom:10、scroll
   型单行 ~25px，右端带滚动箭头）与 x 轴刻度：52px 使底边落在 grid 下界
   （option.grid.bottom=50）之上，图例的右端与箭头不再被盖住。
   底色/边框只走 token（dark/light 双主题）。
   容器（.wafer-chart-wrap）窄于 600px 才隐藏——这是安全下限而非常规形态：
   Electron 默认 1400 宽窗口下图表容器约 820px、Playwright 1280 视口下约 735px，
   两档都必须常驻（旧阈值 899px 会把这两种默认形态都判成隐藏）。 */
.wafer-overview-mini {
  position: absolute;
  right: 8px;
  bottom: 52px;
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
@container (max-width: 600px) {
  .wafer-overview-mini {
    display: none;
  }
}
</style>
