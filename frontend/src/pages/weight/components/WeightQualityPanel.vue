<script setup lang="ts">
import { computed } from 'vue'
import type { WeightWorkspaceDocDto } from '../weightWorkspaceTypes'

const props = defineProps<{
  doc: WeightWorkspaceDocDto
  excludeOutliers: boolean
  busy: boolean
}>()
const emit = defineEmits<{ (e: 'toggle-outliers'): void }>()

const c = computed(() => props.doc.counters)
const consistency = computed(() => props.doc.quality.item_consistency)
const missingBadSources = computed(() =>
  consistency.value.per_source.filter((p) => p.missing.length))
const excluded = computed(() =>
  props.doc.items.filter((it) => it.excluded_chips.length)
    .map((it) => ({ name: it.name, chips: it.excluded_chips })))
const patterns = computed(() => props.doc.quality.missing_patterns)
</script>

<template>
  <section class="weight-quality" data-testid="weight-quality-panel">
    <h3 class="q-title">数据质量</h3>
    <div class="q-summary">
      <span data-testid="weight-quality-filtered">无效值剔除 {{ c.filtered_values }}</span>
      <span>缺失单元格 {{ c.missing_cells }}</span>
      <span>项 {{ c.items }} · 系列 {{ c.series }}</span>
    </div>
    <div class="q-row">
      <button type="button" role="switch" class="q-switch" :class="{ on: excludeOutliers }"
              data-testid="weight-outlier-switch"
              :aria-checked="excludeOutliers" :disabled="busy"
              @click="emit('toggle-outliers')">离群剔除（IQR，上限 10%）</button>
      <ul v-if="excluded.length" class="q-excluded">
        <li v-for="e in excluded" :key="e.name">{{ e.name }}: {{ e.chips.join(', ') }}</li>
      </ul>
    </div>
    <div v-if="consistency.inconsistent" class="q-warn" data-testid="weight-consistency-warn">
      <div>跨源 Item 不一致：</div>
      <ul>
        <li v-for="p in missingBadSources" :key="p.source_id">
          {{ p.name }} 缺少 {{ p.missing.length }} 项：{{ p.missing.join('、') }}
        </li>
      </ul>
    </div>
    <div v-if="patterns.length" class="q-missing">
      <div class="q-sub">缺失形态（按芯片聚合）</div>
      <el-table :data="patterns" max-height="320" size="small" border>
        <el-table-column prop="chip" label="芯片" width="140" />
        <el-table-column prop="source_id" label="来源" width="100" />
        <el-table-column prop="full_items" label="整项缺失" width="100" />
        <el-table-column prop="partial_items" label="部分缺失" width="100" />
        <el-table-column prop="missing_cells" label="缺失单元格" width="110" />
      </el-table>
    </div>
  </section>
</template>

<style scoped>
.weight-quality {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  background: var(--card);
  box-shadow: var(--shadow-sm);
}

.q-title {
  margin: 0;
  font-size: var(--p-fs-lead);
  font-weight: 700;
  color: var(--text);
}

.q-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  font-size: var(--p-fs-small);
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

.q-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
}

.q-switch {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-full);
  background: var(--bg-2);
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s, background 0.15s;
}

.q-switch.on {
  border-color: transparent;
  background: var(--grad-brand);
  color: var(--on-brand);
}

/* night 的 amber 渐变上白字对比度不足：与 WeightActionButton 同口径取深墨。 */
:global([data-theme='night']) .q-switch.on {
  color: var(--p-slate-950);
}

.q-switch:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.q-switch:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.q-excluded {
  margin: 0;
  padding-left: 18px;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}

.q-warn {
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--warn) 38%, transparent);
  border-radius: var(--p-radius-md);
  background: color-mix(in srgb, var(--warn) 12%, transparent);
  color: var(--warn);
  font-size: var(--p-fs-small);
}

.q-warn ul {
  margin: 6px 0 0;
  padding-left: 18px;
}

.q-missing {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.q-sub {
  font-size: var(--p-fs-small);
  font-weight: 600;
  color: var(--text);
}
</style>
