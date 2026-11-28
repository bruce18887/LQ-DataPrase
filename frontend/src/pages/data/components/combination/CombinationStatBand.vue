<template>
  <section class="combination-summary" data-testid="combination-summary">
    <div class="combination-summary__item">
      <span class="combination-summary__label">组合总数</span>
      <strong class="combination-summary__value">{{ stats.total }}</strong>
    </div>
    <div class="combination-summary__item">
      <span class="combination-summary__label">批次组合</span>
      <strong class="combination-summary__value">{{ stats.batch }}</strong>
    </div>
    <div class="combination-summary__item">
      <span class="combination-summary__label">组合内文件</span>
      <strong class="combination-summary__value">{{ stats.files }}</strong>
    </div>
    <div class="combination-summary__item">
      <span class="combination-summary__label">未分组单文件</span>
      <strong class="combination-summary__value">{{ stats.ungrouped }}</strong>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { CombinationStats } from './combinationStats'

defineProps<{ stats: CombinationStats }>()
</script>

<style scoped>
.combination-summary {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-space-6);
  padding: var(--p-space-3) var(--p-space-4);
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  box-shadow: var(--shadow-sm);
}
.combination-summary__item { display: grid; gap: var(--p-space-1); min-width: 120px; }
.combination-summary__label { color: var(--text-2); font-size: var(--p-fs-dense); }
.combination-summary__value {
  color: var(--text);
  font-size: var(--p-fs-title);
  font-variant-numeric: tabular-nums;
}
</style>
