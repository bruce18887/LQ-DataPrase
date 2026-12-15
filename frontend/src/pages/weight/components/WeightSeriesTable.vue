<script setup lang="ts">
import { computed } from 'vue'
import { formatWeightCell, groupColor } from '../weightChartOption'
import { groupLabel, itemCodeMax } from '../weightWorkspaceTypes'
import type { GroupNames, WeightItemDto } from '../weightWorkspaceTypes'

const props = defineProps<{
  item?: WeightItemDto
  showMean: boolean
  colors: string[]
  mode: 'single' | 'compare'
  groupNames: GroupNames
  visibleBatches: number[]
}>()

interface Row {
  key: string
  index: string
  name: string
  group: string
  values: (number | null)[]
  isMean: boolean
}

/** 行构建（spec §3.3 / v2 工作台）：
 *  单组 = 可见系列 +（`showMean` 时 1 条 combined 均值行）；
 *  双组 = 可见系列 + 每可见组 1 条组均值行。系列名不唯一，`key` 用组内下标而不是名字。 */
const rows = computed<Row[]>(() => {
  const it = props.item
  if (!it) return []
  const out: Row[] = []
  it.series.forEach((s, i) => {
    if (!props.visibleBatches.includes(s.group)) return
    out.push({
      key: `s-${i}`,
      index: String(i + 1),
      name: s.name,
      group: props.mode === 'compare' ? groupLabel(props.groupNames, s.group) : '',
      values: s.values,
      isMean: false,
    })
  })
  if (props.mode === 'single') {
    if (props.showMean) {
      out.push({
        key: 'mean', index: '', name: `${it.name}_Avg`, group: '',
        values: it.combined.mean, isMean: true,
      })
    }
  } else {
    for (const g of ([1, 2] as const)) {
      if (!props.visibleBatches.includes(g)) continue
      out.push({
        key: `mean-${g}`,
        index: '',
        name: `${groupLabel(props.groupNames, g)} 均值`,
        group: groupLabel(props.groupNames, g),
        values: it.groups[String(g) as '1' | '2'].mean,
        isMean: true,
      })
    }
  }
  return out
})

const codeColumns = computed(() =>
  Array.from({ length: props.item ? itemCodeMax(props.item) + 1 : 0 }, (_, i) => i))

/** 组色：对比模式按 1/2 组取色板前两色，单组统一 item 色（colors[0]）。 */
function rowColor(row: Row): string {
  if (row.key === 'mean') return props.colors[0]
  if (row.key.startsWith('mean-')) return groupColor(props.colors, Number(row.key.slice(5)) - 1)
  const series = props.item?.series[Number(row.key.slice(2))]
  return groupColor(props.colors, (series?.group ?? 1) - 1)
}

function cellText(row: Row, code: number): string {
  return formatWeightCell(row.values[code], 5)
}

function rowClassName({ row }: { row: Row }): string {
  return row.isMean ? 'is-mean-row' : ''
}

/** 组底色只在对比模式给第 2 组系列的行染名单格（与 xlsx 导出同口径，不整行铺底）。 */
function isGroup2Row(row: Row): boolean {
  if (props.mode !== 'compare' || row.isMean) return false
  return props.item?.series[Number(row.key.slice(2))]?.group === 2
}

function cellClassName({ row, column }: { row: Row; column: { property?: string } }): string {
  // 固定列必须不透明：组别列与系列名列都要带上 .weight-name-cell 的表体底色。
  if (column.property !== 'name' && column.property !== 'group') return ''
  const cls = ['weight-name-cell']
  if (column.property === 'name') {
    if (row.isMean) cls.push('weight-mean-cell')
    if (isGroup2Row(row)) cls.push('weight-name-tint')
  }
  return cls.join(' ')
}
</script>

<template>
  <div class="weight-table" data-testid="weight-rows">
    <el-table
      :data="rows"
      row-key="key"
      size="small"
      :max-height="560"
      class="dp-table-dense"
      :row-class-name="rowClassName"
      :cell-class-name="cellClassName"
    >
      <el-table-column label="原序号" width="74" align="right" fixed="left">
        <template #default="{ row }">
          <span class="index-text">{{ row.index }}</span>
        </template>
      </el-table-column>
      <el-table-column
        v-if="mode === 'compare'"
        prop="group"
        label="组别"
        min-width="96"
        fixed="left"
      />
      <el-table-column prop="name" label="系列名" min-width="218" fixed="left">
        <template #default="{ row }">
          <span class="series-cell">
            <span class="series-dot" :style="{ backgroundColor: rowColor(row) }" aria-hidden="true" />
            <span class="series-name" :title="row.name">{{ row.name }}</span>
            <span v-if="row.isMean" class="mean-tag">均值</span>
          </span>
        </template>
      </el-table-column>
      <el-table-column
        v-for="code in codeColumns"
        :key="code"
        :label="String(code)"
        min-width="82"
        align="right"
      >
        <template #default="{ row }">{{ cellText(row, code) }}</template>
      </el-table-column>
    </el-table>
  </div>
</template>

<style scoped>
.weight-table {
  width: 100%;
  /* 滚动高度由 el-table 自己的 max-height 承载（仓内表格一律 max-height，不靠父级给高） */
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--p-radius-md);
}

.index-text {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

.series-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.series-dot {
  width: 7px;
  height: 7px;
  flex: 0 0 7px;
  border-radius: 50%;
}

.series-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--p-fs-dense);
  color: var(--text);
}

.mean-tag {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  height: 17px;
  padding: 0 5px;
  border-radius: var(--p-radius-xs);
  background: color-mix(in srgb, var(--brand) 12%, transparent);
  color: var(--brand);
  font-size: var(--p-fs-micro);
  font-weight: 700;
}

:deep(.is-mean-row) {
  font-weight: 600;
}

:deep(.el-table__body td .cell) {
  font-variant-numeric: tabular-nums;
}

:deep(.el-table__cell.weight-name-cell) {
  /* 固定列必须不透明，否则横向滚动时下层单元格会透出来。night 的 --card 是半透明的，
     所以用 EP 表体底色（light #fff / night #16213e）而不是 --card。 */
  background: var(--el-table-tr-bg-color);
}

:deep(.el-table__cell.weight-name-tint) {
  background: color-mix(in srgb, var(--text) 3.5%, var(--el-table-tr-bg-color));
}

:deep(.el-table__body tr:hover .weight-name-cell) {
  background: color-mix(in srgb, var(--brand) 6%, var(--el-table-tr-bg-color));
}

:deep(.el-table__body tr:hover .weight-name-tint) {
  background: color-mix(in srgb, var(--brand) 8%, var(--el-table-tr-bg-color));
}

:deep(.el-table__cell.weight-mean-cell) {
  box-shadow: inset 2px 0 0 var(--brand);
}
</style>
