<!-- frontend/src/pages/analysis/components/ChartDock.vue
     可停靠拼格图表区：外层 el-splitter(vertical) 分行、行内 >1 图再套 el-splitter(horizontal) 分列。
     - 分隔条拖拽改高/宽（Element Plus 内置 el-splitter，零新依赖）
     - 每张图标题栏手柄 ⠿ 触发指针拖拽，拖到别图的 上/下/左/右/中 分别：新行 / 新列 / 交换
     - 「重置布局」+ 标题栏「×关闭 / ⤢最大化」
     模型与持久化在 useChartDock.ts；本组件只管渲染 + 指针命中。
     内容通过按 key 命名的 slot 注入：图体 hist/serial/qq/box/site3d，专属控件 controls-serial/hist/box/site3d
     （专属控件按 controls-<key> 透传；新增一张图仍要改本组件的 TITLES 与 useChartDock 的 ChartKey/ALL_KEYS）。 -->
<template>
  <div class="chart-dock" :class="{ 'is-dragging': !!drag }">
    <div class="chart-dock__bar">
      <span class="chart-dock__hint">拖动手柄可重排图表 · 拖分隔条改单图高宽 · 拖底部横条改整体高度（双击复原）</span>
      <span class="chart-dock__spacer" />
      <el-button size="small" text bg @click="onReset">重置布局</el-button>
    </div>

    <div class="chart-dock__body" :style="{ height: effH + 'px' }">
      <!-- 行：普通 flex 列 + 百分比高度（容器变高时天然等比缩放；el-splitter 会把行
           尺寸锁成 px、不随容器重算，故行不用它）。行间用自定义拖拽条改占比。 -->
      <template v-for="(row, ri) in displayRows" :key="'r:' + row.join('|')">
        <div class="chart-dock__row" :style="{ height: rowHeightCss(ri) }">
          <!-- 单图：直接铺 -->
          <ChartPanel
            v-if="row.length === 1"
            :chart-key="row[0]"
            :title="titleOf(row[0])"
            :icon="iconOf(row[0])"
            :variant="row[0] === 'hist' ? 'top' : 'bottom'"
            :closable="true"
            :maximized="maxKey === row[0]"
            :dragging="drag?.key === row[0]"
            :drop-side="dropSideOf(row[0])"
            :data-key="row[0]"
            :subset-id="isGuestKey(row[0]) ? guestIdOf(row[0]) : null"
            :subset-n="panelOf(row[0])?.result?.total_count ?? null"
            @dragstart="onDragStart"
            @close="onClose(row[0])"
            @maximize="toggleMax(row[0])"
            @restore="toggleMax(null)"
          >
            <SubsetPanelBody v-if="isGuestKey(row[0]) && panelOf(row[0])" :panel="panelOf(row[0])!" />
            <slot v-else :name="row[0]" />
            <template v-if="$slots['controls-' + row[0]]" #controls>
              <slot :name="'controls-' + row[0]" />
            </template>
          </ChartPanel>

          <!-- 多图：横向 splitter 分列（宽度不受底部条影响，el-splitter 足够） -->
          <el-splitter v-else layout="horizontal" :lazy="true" @resize-end="(_i: number, px: number[]) => onColResize(ri, px)">
            <el-splitter-panel
              v-for="(key, ci) in row"
              :key="key"
              :min="'240px'"
              :size="colPctStr(ri, ci)"
            >
              <ChartPanel
                :chart-key="key"
                :title="titleOf(key)"
                :icon="iconOf(key)"
                :variant="key === 'hist' ? 'top' : 'bottom'"
                :closable="true"
                :maximized="maxKey === key"
                :dragging="drag?.key === key"
                :drop-side="dropSideOf(key)"
                :data-key="key"
                :subset-id="isGuestKey(key) ? guestIdOf(key) : null"
                :subset-n="panelOf(key)?.result?.total_count ?? null"
                @dragstart="onDragStart"
                @close="onClose(key)"
                @maximize="toggleMax(key)"
                @restore="toggleMax(null)"
              >
                <SubsetPanelBody v-if="isGuestKey(key) && panelOf(key)" :panel="panelOf(key)!" />
                <slot v-else :name="key" />
                <template v-if="$slots['controls-' + key]" #controls>
                  <slot :name="'controls-' + key" />
                </template>
              </ChartPanel>
            </el-splitter-panel>
          </el-splitter>
        </div>

        <!-- 行间自定义水平拖拽条：改上下两行占比（仅多行时） -->
        <div
          v-if="ri < displayRows.length - 1"
          class="chart-dock__rowbar"
          :class="{ 'is-active': rowResize }"
          role="separator"
          aria-orientation="horizontal"
          title="上下拖动调整两行高度"
          @pointerdown="onRowDown(ri, $event)"
        >
          <span class="chart-dock__rowbar-grip" />
        </div>
      </template>
    </div>

    <!-- 底部横条：按住上下拖改整个图表区高度；双击回到按行数自动高度 -->
    <div
      class="chart-dock__resize"
      :class="{ 'is-active': heightResize }"
      role="separator"
      aria-orientation="horizontal"
      title="上下拖动调整图表区整体高度（双击复原自动）"
      @pointerdown="onHeightDown"
      @dblclick="resetHeight"
    >
      <span class="chart-dock__resize-grip" />
    </div>

    <!-- 拖拽跟随的幽灵标签 -->
    <div v-if="drag" class="chart-dock__ghost" :style="{ left: drag.x + 'px', top: drag.y + 'px' }">
      {{ titleOf(drag.key) }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type Component } from 'vue'
import { Histogram, Share } from '@element-plus/icons-vue'
import ChartPanel from './ChartPanel.vue'
import SubsetPanelBody from './SubsetPanelBody.vue'
import Site3D from '../../../components/icons/Site3D.vue'
import QQPlot from '../../../components/icons/QQPlot.vue'
import BoxPlot from '../../../components/icons/BoxPlot.vue'
import { useChartDock, pctFromPx, isGuestKey, guestIdOf, DOCK_BODY_MIN_H, DOCK_BODY_MAX_H, type ChartKey, type DockKey } from '../composables/useChartDock'
import { useSubsetPanels } from '../composables/useSubsetPanels'
import { subsetPanelTitle } from '../composables/selectionGeometry'
import { MIN_ROW_H, defaultRowPcts, effBodyH, rowBars } from '../composables/dockGeometry'

const props = defineProps<{ activeKeys: ChartKey[] }>()
const emit = defineEmits<{ (e: 'close', key: ChartKey): void }>()

const dock = useChartDock(() => props.activeKeys)
const { rows, rowPcts, colPcts, bodyH } = dock
const subsetPanels = useSubsetPanels()

const TITLES: Record<ChartKey, string> = {
  hist: '直方图', serial: '序列分布', qq: 'QQ 图', box: '箱线图', site3d: '3D柱状图',
}
// 标题栏图标与标题同源（同一个 ChartKey），五支各归其概念（Global Constraint 5：一个概念一个字形）：
// - hist：EP `Histogram`（实心柱状），与同屏左栏「范围对比」同一概念、同一形；
// - serial：EP `Share`。EP 没有「点沿序列铺开」的语义位：`TrendCharts` / `DataLine` / `DataAnalysis`
//   分别是侧栏「数据分析 / SPC 分析 / 权重画图」的常驻字形（同一屏里就在旁边），复用会把导航与图种
//   读混；`Sort` 读作排序控件、`ScaleToOriginal` 在 1em 下与 `Histogram` 同读成柱状。`Share` 是
//   EP 里唯一「离散点成序列」的几何（3 点 + 2 连线），与另外四支互不撞形；
// - qq / box：自制 `QQPlot` / `BoxPlot`，与左栏两张统计表卡头同形（同一概念在整页只有一支字形）；
// - site3d：自制 `Site3D`（左栏那张常驻「Site统计」是站点统计表，走 EP `Position`，不占这支）。
// 全量 `Record`（不是 `Partial`）：加一张图就补一支字形，漏了由类型直接报错，不靠人眼。
const ICONS: Record<ChartKey, Component> = {
  hist: Histogram, serial: Share, qq: QQPlot, box: BoxPlot, site3d: Site3D,
}
// 子集面板（guest key）一律不配标题图标：它借用的是宿主图的标题语义，塞一支具体图种的字形会指错概念。
const iconOf = (k: DockKey) => isGuestKey(k) ? undefined : ICONS[k]
const panelOf = (k: DockKey) => isGuestKey(k) ? subsetPanels.panels.value.find((p) => p.id === guestIdOf(k)) ?? null : null
const titleOf = (k: DockKey) => {
  if (isGuestKey(k)) {
    const p = panelOf(k)
    return p ? subsetPanelTitle(p.param, p.selection, p.result?.total_count ?? null) : k
  }
  return TITLES[k] ?? k
}
const onClose = (k: DockKey) => {
  if (isGuestKey(k)) { dock.removeGuest(k); subsetPanels.remove(guestIdOf(k)); return }
  emit('close', k)
}

// 最大化：临时只显示某一张（视图态，不持久化）
const maxKey = ref<DockKey | null>(null)
function toggleMax(k: DockKey | null) {
  maxKey.value = k
}

// activeKeys 变化 → 补/去面板（保留既有相对顺序与尺寸）。
// 勾选集一变就退出最大化：maxKey 若残留，最大化期间勾选的图不显示、
// 关掉的图重新勾上会突然独占全屏，用户怎么点都回不去（只能刷新）。
// 挂载首拍（immediate）只对齐渲染不落盘：此刻勾选可能尚未从账号记忆恢复
// （active 暂为 ['hist']），落盘会把已存布局裁剪降级；记忆 settle 后由
// wireMemory 以最终 active 做唯一权威 reconcile+落盘。
let dockMounted = false
watch(() => props.activeKeys.join(','), () => {
  maxKey.value = null
  dock.reconcile(props.activeKeys, { persist: dockMounted })
  dockMounted = true
}, { immediate: true })

const visibleRows = computed(() => rows.value.filter((r) => r.length > 0))
const displayRows = computed<DockKey[][]>(() => {
  if (maxKey.value && visibleRows.value.some((r) => r.includes(maxKey.value!))) return [[maxKey.value]]
  return visibleRows.value
})

/* ── 整体高度：行有像素目标，容器由目标之和反推；底部横条可覆盖（bodyH 持久化）──
   旧实现是「容器 = max(640, min(行数×460, 1400))」+ 占比模板 [58, 42/(n−1)]，
   辅助行随图数增多被 42% 持续摊薄（3 行 286px、4 行 192px，已低于自家 200px 拖拽
   下限），且 bodyH 一旦拖出就固定，再加图只是重新切分同一坨像素。现在每行有目标
   高度、容器随行数线性增长（页面滚动而非挤压），并保留 MIN_ROW_H 渲染兜底。
   兜底只作用于渲染期，不回写 bodyH —— 用户拖出的整体高度不得被悄悄改掉。 */
const effH = computed(() => effBodyH(bodyH.value, displayRows.value, rowPcts.value))

const heightResize = ref(false)
function onHeightDown(ev: PointerEvent) {
  if (ev.button !== 0) return
  ev.preventDefault()
  const startY = ev.clientY
  const startH = effH.value
  heightResize.value = true
  document.body.style.userSelect = 'none'
  const onMove = (e: PointerEvent) => {
    const next = Math.max(DOCK_BODY_MIN_H, Math.min(DOCK_BODY_MAX_H, startH + (e.clientY - startY)))
    bodyH.value = next
  }
  const onUp = () => {
    heightResize.value = false
    document.body.style.userSelect = ''
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
    dock.setBodyH(bodyH.value) // 松手一次性落盘（拖拽中只改内存）
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}
function resetHeight() {
  dock.setBodyH(null)
}

// 行高：占比% 减去「行间拖拽条」占位（ROWBAR_H × (行数−1)），使各行 + 分隔条
// 正好铺满 dock body、且随 body 变高按占比等比缩放。flex-grow 置 0 以免被均分覆盖。
const rowHeightCss = (ri: number) => {
  const fallback = defaultRowPcts(displayRows.value)[ri] ?? 100
  const pct = Number.isFinite(rowPcts.value[ri]) ? rowPcts.value[ri] : fallback
  return `calc(${pct}% - ${(rowBars(displayRows.value.length) * pct) / 100}px)`
}

const colPctStr = (ri: number, ci: number) => {
  const c = colPcts.value[ri]?.[ci]
  return Number.isFinite(c) ? `${c}%` : undefined
}

// 行间自定义拖拽条：按住上下拖，把两行的高度占比此消彼长（受单行最低 MIN_ROW_H 约束，
// 与渲染期兜底 effBodyH 同一个常量，不再各写一份 200）
const rowResize = ref(false)
function onRowDown(ri: number, ev: PointerEvent) {
  if (ev.button !== 0 || maxKey.value) return
  ev.preventDefault()
  const startY = ev.clientY
  const a0 = rowPcts.value[ri] ?? 50
  const b0 = rowPcts.value[ri + 1] ?? 50
  const bodyPx = effH.value
  const minPct = (MIN_ROW_H / bodyPx) * 100
  rowResize.value = true
  document.body.style.userSelect = 'none'
  const onMove = (e: PointerEvent) => {
    const dPct = ((e.clientY - startY) / bodyPx) * 100
    let a = a0 + dPct
    let b = b0 - dPct
    if (a < minPct) { a = minPct; b = a0 + b0 - minPct }
    if (b < minPct) { b = minPct; a = a0 + b0 - minPct }
    const next = [...rowPcts.value]
    next[ri] = a
    next[ri + 1] = b
    // 拖拽中只改内存，松手落盘 —— 与下方整体高度条（onHeightDown）同一口径。
    // 走 dock.setRowPcts 会每帧 JSON.stringify + localStorage + 账号级状态上报（约 60Hz）。
    rowPcts.value = next
  }
  const onUp = () => {
    rowResize.value = false
    document.body.style.userSelect = ''
    dock.setRowPcts(rowPcts.value)
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}
function onColResize(ri: number, pxSizes: number[]) {
  if (maxKey.value) return // 同上：避免把 [100] 之类临时尺寸持久化
  dock.setColPcts(ri, pctFromPx(pxSizes))
}
function onReset() {
  maxKey.value = null
  dock.reset(props.activeKeys)
}

/* ── 拖拽换布局 ───────────────────────────────── */
const drag = ref<{ key: DockKey; x: number; y: number } | null>(null)
const dropTarget = ref<{ key: DockKey; dir: DropDir } | null>(null)
type DropDir = 'left' | 'right' | 'above' | 'below' | 'swap'

const dropSideOf = (key: DockKey): DropDir | null =>
  dropTarget.value && dropTarget.value.key === key && drag.value && drag.value.key !== key
    ? dropTarget.value.dir
    : null

function onDragStart(key: DockKey, ev: PointerEvent) {
  drag.value = { key, x: ev.clientX, y: ev.clientY }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
}

function onPointerMove(ev: PointerEvent) {
  if (!drag.value) return
  drag.value = { ...drag.value, x: ev.clientX, y: ev.clientY }
  const hit = hitTest(ev.clientX, ev.clientY)
  dropTarget.value = hit && hit.key !== drag.value.key ? hit : null
}

/** 命中指针下的面板，按象限给出放置方向 */
function hitTest(x: number, y: number): { key: DockKey; dir: DropDir } | null {
  const el = document.elementFromPoint(x, y)?.closest('[data-key]') as HTMLElement | null
  if (!el) return null
  const key = el.dataset.key as DockKey
  if (!key || key === drag.value?.key) return null
  const r = el.getBoundingClientRect()
  const rx = (x - r.left) / r.width
  const ry = (y - r.top) / r.height
  let dir: DropDir
  if (ry < 0.28) dir = 'above'
  else if (ry > 0.72) dir = 'below'
  else if (rx < 0.3) dir = 'left'
  else if (rx > 0.7) dir = 'right'
  else dir = 'swap'
  return { key, dir }
}

function onPointerUp() {
  const d = drag.value
  const t = dropTarget.value
  if (d && t && d.key !== t.key) dock.moveTo(d.key, t.key, t.dir)
  cleanupDrag()
}

function cleanupDrag() {
  drag.value = null
  dropTarget.value = null
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerUp)
}
onBeforeUnmount(cleanupDrag)
</script>

<style scoped>
.chart-dock {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.chart-dock__bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}
.chart-dock__hint {
  font-size: var(--p-fs-micro);
  color: var(--text-3);
}
.chart-dock__spacer { flex: 1; }
.chart-dock__body {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 0;
}
/* 行：高度由 inline calc(占比% − rowbar 占位) 精确决定，flex 不 grow/shrink
   （否则被均分覆盖占比）。随 dock body 变高按占比等比缩放。 */
.chart-dock__row {
  flex: 0 0 auto;
  min-height: 0;
  display: flex;
}
.chart-dock__row > * { flex: 1; min-width: 0; min-height: 0; }
/* 行间自定义水平拖拽条 */
.chart-dock__rowbar {
  flex: 0 0 auto;
  height: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: row-resize;
  border-radius: 5px;
  background: var(--bg-3, #f0f1f3);
  touch-action: none;
}
.chart-dock__rowbar:hover { background: color-mix(in srgb, var(--brand) 14%, var(--bg-3)); }
.chart-dock__rowbar.is-active { background: color-mix(in srgb, var(--brand) 24%, var(--bg-3)); }
.chart-dock__rowbar-grip {
  width: 36px;
  height: 3px;
  border-radius: 2px;
  background: var(--text-3, #9ca3af);
}
/* 底部整体高度拖拽横条 */
.chart-dock__resize {
  flex: 0 0 auto;
  height: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: row-resize;
  border-radius: 6px;
  background: var(--bg-3, #f0f1f3);
  border: 1px solid var(--border-2, #e4e7ed);
  touch-action: none;
}
.chart-dock__resize:hover { background: color-mix(in srgb, var(--brand) 12%, var(--bg-3)); }
.chart-dock__resize.is-active { background: color-mix(in srgb, var(--brand) 22%, var(--bg-3)); }
.chart-dock__resize-grip {
  width: 36px;
  height: 3px;
  border-radius: 2px;
  background: var(--text-3, #9ca3af);
}
.chart-dock.is-dragging { user-select: none; }
.chart-dock.is-dragging :deep(.chart-b) { pointer-events: none; }

.chart-dock__ghost {
  position: fixed;
  z-index: 3000;
  transform: translate(12px, 12px);
  pointer-events: none;
  padding: 4px 10px;
  font-size: var(--p-fs-dense);
  font-weight: 600;
  color: var(--on-brand, #fff);
  background: var(--brand, #2563eb);
  border-radius: 4px;
  box-shadow: var(--shadow-sm, 0 2px 8px rgba(0, 0, 0, 0.15));
  white-space: nowrap;
}
/* el-splitter 撑满 body（body 高度由内联 style 决定） */
.chart-dock__body :deep(.el-splitter) { height: 100%; }
.chart-dock__body :deep(.el-splitter-panel) { overflow: hidden; }
</style>
