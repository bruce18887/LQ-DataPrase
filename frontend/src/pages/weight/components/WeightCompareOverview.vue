<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GroupNames, WeightItemDto, WeightWorkspaceDocDto } from '../weightWorkspaceTypes'
import { COMPARE_DIFF_THRESHOLD_PCT, compareMetrics, groupLabel } from '../weightWorkspaceTypes'
import { formatWeightLabel } from '../weightChartOption'

const props = defineProps<{ doc: WeightWorkspaceDocDto; groupNames: GroupNames }>()
const emit = defineEmits<{ (e: 'open', itemIndex: number): void; (e: 'export-csv'): void }>()
const onlyDiff = ref(false)

interface Card { index: number; item: WeightItemDto; m: NonNullable<ReturnType<typeof compareMetrics>> }
const cards = computed<Card[]>(() => {
  const out: Card[] = []
  props.doc.items.forEach((item, index) => {
    const m = compareMetrics(item)
    if (!m) return
    if (onlyDiff.value && m.maxRelDiffPct < COMPARE_DIFF_THRESHOLD_PCT) return
    out.push({ index, item, m })
  })
  return out
})
const g1 = computed(() => groupLabel(props.groupNames, 1))
const g2 = computed(() => groupLabel(props.groupNames, 2))
</script>

<template>
  <section class="weight-compare" data-testid="weight-compare-overview">
    <header class="compare-head">
      <label class="compare-filter">
        <input v-model="onlyDiff" type="checkbox" data-testid="weight-compare-only-diff">
        仅看差异 ≥ {{ COMPARE_DIFF_THRESHOLD_PCT }}% 的 Item
      </label>
      <button type="button" class="compare-export" data-testid="weight-export-compare-csv" @click="emit('export-csv')">
        导出对比 CSV
      </button>
    </header>
    <p v-if="!cards.length" class="compare-empty">当前过滤条件下没有可对比的测试项（两组需同时有数据）。</p>
    <div class="compare-grid">
      <button v-for="c in cards" :key="c.index" type="button" class="compare-card"
              data-testid="weight-compare-card" :data-item="c.item.name" @click="emit('open', c.index)">
        <span class="compare-name">{{ c.item.name }}</span>
        <span class="compare-n">{{ g1 }} N={{ c.m.n1 }} · {{ g2 }} N={{ c.m.n2 }}</span>
        <span class="compare-diff">max|Δ| {{ formatWeightLabel(c.m.maxAbsDiff) }}</span>
        <span class="compare-diff">mean|Δ| {{ formatWeightLabel(c.m.meanAbsDiff) }}</span>
        <span class="compare-diff">最大相对差异 {{ c.m.maxRelDiffPct.toFixed(2) }}%</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.weight-compare {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.compare-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.compare-filter {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--p-fs-small);
  color: var(--text-2);
  cursor: pointer;
}

.compare-filter input {
  accent-color: var(--brand);
}

.compare-export {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-md);
  background: var(--card);
  color: var(--text);
  font-size: var(--p-fs-dense);
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}

.compare-export:hover {
  border-color: var(--brand);
  color: var(--brand);
}

.compare-export:focus-visible,
.compare-card:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.compare-empty {
  margin: 0;
  padding: 24px 12px;
  border: 1px dashed var(--border-2);
  border-radius: var(--p-radius-lg);
  color: var(--text-2);
  font-size: var(--p-fs-small);
  text-align: center;
}

.compare-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 12px;
}

.compare-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  background: var(--card);
  color: var(--text-2);
  text-align: left;
  font-size: var(--p-fs-micro);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s;
}

.compare-card:hover {
  border-color: var(--brand);
  box-shadow: var(--shadow-sm);
}

.compare-name {
  font-size: var(--p-fs-lead);
  font-weight: 700;
  color: var(--text);
  word-break: break-all;
}

.compare-n {
  color: var(--text-3);
}

.compare-diff {
  color: var(--text-2);
}
</style>
