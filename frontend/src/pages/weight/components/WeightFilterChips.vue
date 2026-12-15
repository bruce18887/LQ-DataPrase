<script setup lang="ts">
import { Select, Remove } from '@element-plus/icons-vue'
import { DASH_BY_WITHIN_GROUP } from '../weightChartOption'
import { groupLabel } from '../weightWorkspaceTypes'
import type { GroupNames, WeightItemDto } from '../weightWorkspaceTypes'

const props = defineProps<{
  items: WeightItemDto[]
  visible: number[]
  visibleBatches: number[]
  /** 双组对比模式：才有「组别」那排。 */
  compare: boolean
  /** 单组且全部测试项系列 ≤4：才显示「组内曲线」槽位排，否则给下钻提示。 */
  showSlots: boolean
  slotTotal: number
  visibleSlots: number[]
  groupNames: GroupNames
}>()
const emit = defineEmits<{
  (e: 'update:visible', value: number[]): void
  (e: 'update:visible-batches', value: number[]): void
  (e: 'update:visible-slots', value: number[]): void
}>()

function isOn(index: number): boolean {
  return props.visible.includes(index)
}

function toggle(index: number) {
  const next = new Set(props.visible)
  next.has(index) ? next.delete(index) : next.add(index)
  emit('update:visible', [...next].sort((a, b) => a - b))
}

function selectAll() {
  emit('update:visible', props.items.map((_, index) => index))
}

function clearAll() {
  emit('update:visible', [])
}

function isBatchOn(group: number): boolean {
  return props.visibleBatches.includes(group)
}

function toggleBatch(group: 1 | 2) {
  const next = new Set(props.visibleBatches)
  next.has(group) ? next.delete(group) : next.add(group)
  emit('update:visible-batches', [...next].sort((a, b) => a - b))
}

function isSlotOn(within: number): boolean {
  return props.visibleSlots.includes(within)
}

function toggleSlot(within: number) {
  const next = new Set(props.visibleSlots)
  next.has(within) ? next.delete(within) : next.add(within)
  emit('update:visible-slots', [...next].sort((a, b) => a - b))
}

/** chip 里那条小线就是本槽在图上用的线型：只写数字的话，用户得自己去数第几条是虚线。
 *  ECharts 的 'dashed'/'dotted' 不是合法的 SVG dasharray，这里按本组件的画法各给一档。 */
function svgDash(within: number): string | undefined {
  const d = DASH_BY_WITHIN_GROUP[within % DASH_BY_WITHIN_GROUP.length]
  if (d === 'solid') return undefined
  if (d === 'dashed') return '5 3'
  if (d === 'dotted') return '1.5 2.5'
  return (d as number[]).join(' ')
}
</script>

<template>
  <section class="weight-filters">
    <div class="weight-filter-head">
      <h3>测试项</h3>
      <span class="count">已选 {{ visible.length }} / {{ items.length }}</span>
      <span class="grow" />
      <!-- Task 6：这两颗是**原生 `<button class="text-action">`**（基线扫描只数了 el-button，
           原分析漏记）。保持原生元素——为了套 `el-button` 的四要素去换 DOM 语义是本末倒置，
           尺寸继续由 `.text-action` 现有的 `padding`/`font-size` 出口给（不新写 px），
           同文案走原生 `title`，可访问名走原生 `aria-label`。 -->
      <button
        type="button"
        class="text-action"
        aria-label="全选"
        title="全选"
        data-testid="weight-action-select-all"
        @click="selectAll"
      ><el-icon><Select /></el-icon></button>
      <button
        type="button"
        class="text-action muted"
        aria-label="清空"
        title="清空"
        data-testid="weight-action-clear"
        @click="clearAll"
      ><el-icon><Remove /></el-icon></button>
    </div>

    <div class="weight-chips" role="group" aria-label="测试项开关">
      <label
        v-for="(item, index) in items"
        :key="index"
        class="weight-chip weight-chip--group"
        :class="{ 'is-checked': isOn(index) }"
        :data-item-index="index"
      >
        <input
          type="checkbox"
          class="weight-chip-input"
          :checked="isOn(index)"
          @change="toggle(index)"
        >
        <span class="chip-name" :title="item.name">{{ item.name }}</span>
      </label>
    </div>

    <div v-if="compare" class="weight-slot-row">
      <h3>组别</h3>
      <div class="weight-chips weight-chips--slots" role="group" aria-label="组别开关">
        <label
          v-for="g in ([1, 2] as const)"
          :key="g"
          class="weight-chip weight-chip--batch"
          :class="{ 'is-checked': isBatchOn(g) }"
        >
          <input
            type="checkbox"
            class="weight-chip-input"
            :checked="isBatchOn(g)"
            @change="toggleBatch(g)"
          >
          <span class="chip-name" :title="groupLabel(groupNames, g)">{{ groupLabel(groupNames, g) }}</span>
        </label>
      </div>
      <span class="slots-hint">组别只决定明细表显示哪一组的系列；图恒画两组均值</span>
    </div>

    <div v-if="showSlots" class="weight-slot-row">
      <h3>组内曲线</h3>
      <div class="weight-chips weight-chips--slots" role="group" aria-label="组内曲线开关">
        <label
          v-for="n in slotTotal"
          :key="n"
          class="weight-chip weight-chip--slot"
          :class="{ 'is-checked': isSlotOn(n - 1) }"
        >
          <input
            type="checkbox"
            class="weight-chip-input"
            :checked="isSlotOn(n - 1)"
            @change="toggleSlot(n - 1)"
          >
          <svg class="chip-line" viewBox="0 0 22 6" aria-hidden="true" focusable="false">
            <line x1="0" y1="3" x2="22" y2="3" stroke="currentColor" stroke-width="1.6" :stroke-dasharray="svgDash(n - 1)" />
          </svg>
          <span class="chip-name">{{ n }}</span>
        </label>
      </div>
      <span class="slots-hint">
        均值线为灰色细虚线 · 这里只关图表，明细表与导出的 xlsx 仍含全部曲线
      </span>
    </div>
    <p v-else class="weight-more-hint">
      {{ compare
        ? '对比模式：图中恒画两组均值，可在图表卡内下钻叠加系列'
        : '系列数超过 4：图中默认只画均值，可在图表卡内下钻叠加单条曲线' }}
    </p>
  </section>
</template>

<style scoped>
.weight-filters {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.weight-filter-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.weight-filter-head h3 {
  font-size: var(--p-fs-small);
  font-weight: 700;
  color: var(--text);
}

.weight-filter-head .count {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

.weight-filter-head .grow {
  flex: 1;
}

/* 一排放得下：标题 + 两颗动作 + 说明。分两行会让工作区卡白涨 38px（1280 实测）。 */
.weight-slot-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 9px;
}

.weight-slot-row h3 {
  font-size: var(--p-fs-small);
  font-weight: 700;
  color: var(--text);
}

.slots-hint {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}

.weight-more-hint {
  margin-top: 9px;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}

.text-action {
  padding: 2px 4px;
  border: 0;
  border-radius: var(--p-radius-xs);
  background: transparent;
  color: var(--brand);
  font-size: var(--p-fs-micro);
  font-weight: 600;
  cursor: pointer;
  /* Task 6 后按钮里只剩图标：给个 1em 的行盒，图标不会把按钮高度压成 0，
     尺寸本身仍由本类的 font-size 出口下发（不新写 px）。 */
  line-height: 1;
  display: inline-flex;
  align-items: center;
}

.text-action.muted {
  color: var(--text-2);
}

.text-action:hover {
  background: color-mix(in srgb, var(--brand) 10%, transparent);
}

.weight-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  max-height: 120px;
  overflow-y: auto;
}

/* 槽位 chip 是单字符，一行放得下；不给它测试项那档 120px 的滚动高度 */
.weight-chips--slots {
  flex: 0 0 auto;
  max-height: none;
  overflow-y: visible;
}

.weight-chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  height: 27px;
  padding: 0 9px;
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-full);
  background: var(--card);
  color: var(--text-2);
  font-size: var(--p-fs-micro);
  font-weight: 600;
  cursor: pointer;
  user-select: none;
  transition: border-color 0.12s, color 0.12s, background 0.12s;
}

.weight-chip--slot {
  min-width: 44px;
  justify-content: center;
  font-variant-numeric: tabular-nums;
}

.weight-chip:hover {
  border-color: var(--brand);
  color: var(--text);
}

.weight-chip.is-checked {
  border-color: var(--brand);
  background: color-mix(in srgb, var(--brand) 8%, var(--card));
  color: var(--text);
}

.weight-chip:focus-within {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.weight-chip-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.chip-line {
  width: 22px;
  height: 6px;
  flex: 0 0 22px;
  opacity: 0.45;
  transition: opacity 0.12s;
}

.weight-chip.is-checked .chip-line {
  opacity: 1;
}

.chip-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
