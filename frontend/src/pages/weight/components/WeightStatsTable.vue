<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { GroupNames, WeightWorkspaceDocDto } from '../weightWorkspaceTypes'
import { groupLabel } from '../weightWorkspaceTypes'
import { formatWeightLabel } from '../weightChartOption'

const props = defineProps<{
  doc: WeightWorkspaceDocDto
  mode: 'single' | 'compare'
  groupNames: GroupNames
  visibleBatches: number[]
}>()
const selected = ref(0)
watch(() => props.doc, () => { selected.value = 0 })

const options = computed(() => props.doc.items.map((it, i) => ({ label: it.name, value: i })))
const item = computed(() => props.doc.items[selected.value] ?? props.doc.items[0])

interface StatsRow {
  code: number
  n: number; mean: string; std: string; min: string; max: string; missing: number
  n2?: number; mean2?: string; std2?: string; min2?: string; max2?: string; missing2?: number
  delta?: string
}

const rows = computed<StatsRow[]>(() => {
  const it = item.value
  if (!it) return []
  const out: StatsRow[] = []
  for (let b = 0; b < it.width; b++) {
    if (props.mode === 'single') {
      const s = it.combined.stats
      out.push({
        code: b, n: s.n[b], mean: formatWeightLabel(s.mean[b]),
        std: formatWeightLabel(s.std[b]), min: formatWeightLabel(s.min[b]),
        max: formatWeightLabel(s.max[b]), missing: s.missing[b],
      })
    } else {
      const s1 = it.groups['1'].stats
      const s2 = it.groups['2'].stats
      const a = s1.mean[b], c = s2.mean[b]
      out.push({
        code: b,
        n: s1.n[b], mean: formatWeightLabel(a), std: formatWeightLabel(s1.std[b]),
        min: formatWeightLabel(s1.min[b]), max: formatWeightLabel(s1.max[b]), missing: s1.missing[b],
        n2: s2.n[b], mean2: formatWeightLabel(c), std2: formatWeightLabel(s2.std[b]),
        min2: formatWeightLabel(s2.min[b]), max2: formatWeightLabel(s2.max[b]), missing2: s2.missing[b],
        delta: a != null && c != null ? formatWeightLabel(c - a) : '',
      })
    }
  }
  return out
})
const g1 = computed(() => groupLabel(props.groupNames, 1))
const g2 = computed(() => groupLabel(props.groupNames, 2))
function fmt(v: string) { return v === '' ? '—' : v }
</script>

<template>
  <section class="weight-stats" data-testid="weight-stats-table">
    <el-select v-model="selected" class="stats-item-select" size="small" placeholder="选择测试项"
               data-testid="weight-stats-item" :options="options" />
    <el-table :data="rows" max-height="480" size="small" border>
      <el-table-column prop="code" label="Code" width="76" fixed="left" />
      <template v-if="mode === 'single'">
        <el-table-column prop="n" label="N" width="70" />
        <el-table-column label="均值"><template #default="{ row }">{{ fmt(row.mean) }}</template></el-table-column>
        <el-table-column label="σ"><template #default="{ row }">{{ fmt(row.std) }}</template></el-table-column>
        <el-table-column label="最小"><template #default="{ row }">{{ fmt(row.min) }}</template></el-table-column>
        <el-table-column label="最大"><template #default="{ row }">{{ fmt(row.max) }}</template></el-table-column>
        <el-table-column prop="missing" label="缺失" width="70" />
      </template>
      <template v-else>
        <el-table-column :label="`${g1} N`" width="80"><template #default="{ row }">{{ row.n }}</template></el-table-column>
        <el-table-column :label="`${g1} 均值`"><template #default="{ row }">{{ fmt(row.mean) }}</template></el-table-column>
        <el-table-column :label="`${g1} σ`"><template #default="{ row }">{{ fmt(row.std) }}</template></el-table-column>
        <el-table-column :label="`${g1} 最小`"><template #default="{ row }">{{ fmt(row.min) }}</template></el-table-column>
        <el-table-column :label="`${g1} 最大`"><template #default="{ row }">{{ fmt(row.max) }}</template></el-table-column>
        <el-table-column :label="`${g1} 缺失`" width="90"><template #default="{ row }">{{ row.missing }}</template></el-table-column>
        <el-table-column :label="`${g2} N`" width="80"><template #default="{ row }">{{ row.n2 }}</template></el-table-column>
        <el-table-column :label="`${g2} 均值`"><template #default="{ row }">{{ fmt(row.mean2) }}</template></el-table-column>
        <el-table-column :label="`${g2} σ`"><template #default="{ row }">{{ fmt(row.std2) }}</template></el-table-column>
        <el-table-column :label="`${g2} 最小`"><template #default="{ row }">{{ fmt(row.min2) }}</template></el-table-column>
        <el-table-column :label="`${g2} 最大`"><template #default="{ row }">{{ fmt(row.max2) }}</template></el-table-column>
        <el-table-column :label="`${g2} 缺失`" width="90"><template #default="{ row }">{{ row.missing2 }}</template></el-table-column>
        <el-table-column label="Δ(均值)"><template #default="{ row }">{{ fmt(row.delta) }}</template></el-table-column>
      </template>
    </el-table>
  </section>
</template>

<style scoped>
.weight-stats {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  background: var(--card);
  box-shadow: var(--shadow-sm);
}

.stats-item-select {
  width: 200px;
}
</style>
