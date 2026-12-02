<!-- frontend/src/pages/analysis/components/ChartPanel.vue
     单张图的容器外壳：标题栏（图名 + 拖拽手柄 + 可选控件槽 + 最大化/关闭）+ 图体。
     对齐参考原型 .chart-h / .chart-b 的两段结构；标题栏手柄承担 dock 拖拽起点，
     画布本身不响应拖拽（避免与 ECharts 的 dataZoom/tooltip 抢鼠标）。
     根节点携带 chart-wrapper 类名以保持既有 e2e 选择器（--top 直方图 / --bottom 其余）。 -->
<template>
  <div
    class="chart-panel chart-wrapper"
    :class="[variantClass, { 'chart-panel--dragging': dragging, 'is-drop-left': dropSide === 'left', 'is-drop-right': dropSide === 'right', 'is-drop-above': dropSide === 'above', 'is-drop-below': dropSide === 'below', 'is-drop-swap': dropSide === 'swap' }]"
    :data-chart-key="chartKey"
    :data-subset-panel="subsetId != null ? '' : undefined"
    :data-subset-id="subsetId ?? undefined"
    :data-subset-n="subsetId != null ? (subsetN ?? '') : undefined"
  >
    <div class="chart-h">
      <span
        class="chart-h__grip"
        :data-subset-grip="subsetId != null ? '' : undefined"
        role="button"
        tabindex="0"
        aria-label="拖拽以重新排列图表"
        title="按住拖拽以重新排列图表"
        @pointerdown="onGripDown"
        @keydown="onGripKey"
      ><Grip /></span>
      <!-- 标题栏图标（可选）：五张图各一支（来源与选型见 ChartDock 的 ICONS）；
           装饰位不进可访问名，名字仍只由正文承担 -->
      <el-icon v-if="icon" class="chart-h__icon" aria-hidden="true"><component :is="icon" /></el-icon>
      <span class="chart-h__title" :class="{ 'subset-panel__title': subsetId != null }">{{ title }}</span>
      <span class="chart-h__grow" />
      <!-- controls 在 grow 之后 = 标题栏右上角（齿轮设置 / 箱线图控件） -->
      <span class="chart-h__controls"><slot name="controls" /></span>
      <button
        v-if="maximizable"
        class="chart-h__btn"
        type="button"
        :title="maximized ? '还原' : '最大化'"
        @click="maximized ? emit('restore') : emit('maximize')"
      ><CollapseGlyph v-if="maximized" /><ExpandGlyph v-else /></button>
      <button
        v-if="closable"
        class="chart-h__btn"
        type="button"
        :title="subsetId != null ? '关闭子集面板' : '关闭'"
        :aria-label="subsetId != null ? '关闭子集面板' : '关闭图表'"
        @click="emit('close')"
      ><el-icon aria-hidden="true"><Close /></el-icon></button>
    </div>
    <div class="chart-b"><slot /></div>
  </div>
</template>

<script setup lang="ts">
import { computed, type Component } from 'vue'
import { Close } from '@element-plus/icons-vue'
import Grip from '../../../components/icons/Grip.vue'
// 最大化 / 还原两态的对角双箭头替身（2026-09-06「字形不动」，只摆脱字体回退）
import CollapseGlyph from '../../../components/icons/CollapseGlyph.vue'
import ExpandGlyph from '../../../components/icons/ExpandGlyph.vue'
import type { DockKey } from '../composables/useChartDock'

const props = withDefaults(defineProps<{
  chartKey: DockKey
  title: string
  /** 标题栏前缀图标（可选）：五张图各一支（选型与反例见 ChartDock 的 ICONS）；子集面板（guest）一律不传 */
  icon?: Component
  /** 直方图用 --top、其余用 --bottom，兼容 e2e `.chart-wrapper--top/--bottom svg` */
  variant?: 'top' | 'bottom'
  /** 拖拽中：半透明化（本图正在被拖） */
  dragging?: boolean
  /** 该图当前作为放置目标命中的方向；ChartDock 计算后传入 */
  dropSide?: 'left' | 'right' | 'above' | 'below' | 'swap' | null
  closable?: boolean
  maximizable?: boolean
  maximized?: boolean
  /** 会话级子集面板（guest）：非 null 时挂 data-subset-* 契约与手柄标记 */
  subsetId?: number | null
  subsetN?: number | string | null
}>(), {
  variant: 'bottom',
  dragging: false,
  dropSide: null,
  closable: false,
  maximizable: true,
  maximized: false,
  subsetId: null,
  subsetN: null,
})

const emit = defineEmits<{
  (e: 'dragstart', key: DockKey, ev: PointerEvent): void
  (e: 'close'): void
  (e: 'maximize'): void
  (e: 'restore'): void
}>()

const variantClass = computed(() => (props.variant === 'top' ? 'chart-wrapper--top' : 'chart-wrapper--bottom'))

function onGripDown(ev: PointerEvent) {
  // 只响应主键；不 preventDefault，让 CSS 光标反馈接管
  if (ev.button !== 0) return
  emit('dragstart', props.chartKey, ev)
}

// 键盘可达：Enter/Space 起不到拖拽效果（拖拽本身要指针），此处仅提示，不做操作
function onGripKey(ev: KeyboardEvent) {
  if (ev.key === 'Enter' || ev.key === ' ') ev.preventDefault()
}
</script>

<style scoped>
.chart-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  width: 100%;
  height: 100%;
  background: var(--bg-2, #fff);
  border: 1px solid var(--border-2, #e4e7ed);
  border-radius: 6px;
  overflow: hidden;
  transition: box-shadow 120ms ease, opacity 120ms ease;
}
.chart-h {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 0 8px;
  background: var(--bg-3, #f8f9fa);
  border-bottom: 1px solid var(--border-2, #e4e7ed);
  font-size: var(--p-fs-dense);
  font-weight: 600;
  color: var(--text);
  user-select: none;
  flex: 0 0 auto;
}
.chart-h__grip {
  cursor: grab;
  /* --text-3 在白底实测 2.54:1（lessons.md:642 记的第三次复发），换成吃 currentColor
     的细描边 SVG 后更吃不住，按 Global Constraints 6 走 --text-2（两主题都有定义）。 */
  color: var(--text-2);
  padding: 0 4px;
  font-size: var(--p-fs-base);
  line-height: 1;
  border-radius: 3px;
}
.chart-h__grip:hover { color: var(--brand); background: color-mix(in srgb, var(--brand) 10%, transparent); }
.chart-h__grip:active { cursor: grabbing; }
.chart-h__title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* 标题栏图标吃标题的 currentColor（.chart-h 的 --text），两支主题都不另配色。
   尺寸 1em 跟 `.chart-h` 的 `--p-fs-dense`（12px）走，与同屏卡头（.table-header
    等同一个 token）同档；原先写死 `--p-fs-base`(14px) 比自己的标题还大一号。 */
.chart-h__icon { display: inline-flex; align-items: center; font-size: inherit; }
.chart-h__controls { display: inline-flex; align-items: center; gap: 8px; margin-left: 4px; }
.chart-h__grow { flex: 1; }
.chart-h__btn {
  border: 0; background: transparent; cursor: pointer; color: var(--text-2);
  font-size: var(--p-fs-base); line-height: 1; padding: 2px 6px; border-radius: 3px;
}
.chart-h__btn:hover { color: var(--brand); background: color-mix(in srgb, var(--brand) 10%, transparent); }
.chart-b {
  flex: 1;
  min-height: 0;
  /* 1×1 网格：slot 注入的图组件天然铺满单元格（子项默认 stretch），
     规避 scoped CSS 选不到 slot 子节点的问题，也无需子组件自带 flex 规则。
     轨道必须 minmax(0,1fr) 而非裸 1fr：1fr=minmax(auto,1fr)，auto 最小尺寸
     =内容尺寸，会把单元格（连同里面的 ECharts 画布）撑得压不小——dock 里
     拖分隔条缩行高/列宽时图表不再跟随（直方图只因外层恰好 overflow:hidden
     才幸存）。min 0 后单元格严格等于面板体，画布随 ResizeObserver 缩放。 */
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  overflow: hidden;
}

.chart-panel--dragging { opacity: 0.4; }
/* 放置目标高亮：用 inset box-shadow 描边（避免影响面板几何） */
.chart-panel.is-drop-swap  { box-shadow: inset 0 0 0 2px var(--brand); }
.chart-panel.is-drop-left  { box-shadow: inset 6px 0 0 0 var(--brand); }
.chart-panel.is-drop-right { box-shadow: inset -6px 0 0 0 var(--brand); }
.chart-panel.is-drop-above { box-shadow: inset 0 6px 0 0 var(--brand); }
.chart-panel.is-drop-below { box-shadow: inset 0 -6px 0 0 var(--brand); }
</style>
