<script setup lang="ts">
import { computed } from 'vue'
import { useWeightStore } from '../../../stores/weight'
import type { GroupNames } from '../weightWorkspaceTypes'
import type { WeightWorkspaceDocDto } from '../weightWorkspaceTypes'
import WeightSeriesTable from './WeightSeriesTable.vue'

const props = defineProps<{
  doc: WeightWorkspaceDocDto
  showMean: boolean
  colors: string[]
  mode: 'single' | 'compare'
  groupNames: GroupNames
  visibleBatches: number[]
}>()

const store = useWeightStore()
const itemOptions = computed(() => props.doc.items.map((it, i) => ({ label: it.name, value: i })))
const item = computed(() => props.doc.items[store.tableItemIndex] ?? props.doc.items[0])

/** 行数 = 可见组别的系列数 + 均值行：单组 0/1 条 combined，双组每可见组 1 条。 */
const rowCount = computed(() => {
  const it = item.value
  if (!it) return 0
  const series = it.series.filter((s) => props.visibleBatches.includes(s.group)).length
  if (props.mode === 'single') return series + (props.showMean ? 1 : 0)
  return series + props.visibleBatches.filter((g) => g === 1 || g === 2).length
})
</script>

<template>
  <section class="weight-table-view" data-testid="weight-table-view">
    <div class="table-desc">
      <el-select-v2
        v-model="store.tableItemIndex"
        data-testid="weight-table-item"
        class="item-select"
        size="small"
        placeholder="选择测试项"
        :options="itemOptions"
      />
      <span class="desc-text">
        {{ rowCount }} 行 · {{ mode === 'compare' ? '双组各一条均值' : '单组明细，均值行随开关增减' }}
      </span>
      <span class="desc-hint">横向滚动看全部 Code，前两列固定</span>
    </div>

    <WeightSeriesTable
      :item="item"
      :show-mean="showMean"
      :colors="colors"
      :mode="mode"
      :group-names="groupNames"
      :visible-batches="visibleBatches"
    />

    <footer class="table-note">
      「组别」勾选决定列出哪一组的系列：「测试项」与「组内曲线」的勾选只影响图表画廊，不删这里的行。
      单组模式下均值行随「显示均值」开关增减。
    </footer>
  </section>
</template>

<style scoped>
.weight-table-view {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.table-desc {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

.item-select {
  flex: 0 0 auto;
  width: 180px;
}

.desc-hint {
  color: var(--text-3);
}

.table-note {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}
</style>
