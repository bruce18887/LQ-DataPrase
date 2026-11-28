<template>
  <section class="combination-manage-panel" data-testid="combination-manage-panel">
    <header class="combination-manage-header">
      <div>
        <h3>组合列表</h3>
        <p>点击行切换当前范围</p>
      </div>
      <span class="combination-manage-count">{{ combinations.length }} 个组合</span>
    </header>
    <el-table
      :data="rows"
      row-key="key"
      size="small"
      highlight-current-row
      :current-row-key="activeId ?? undefined"
      data-testid="combination-manage-table"
      @row-click="onRowClick"
    >
      <el-table-column label="名称" min-width="220">
        <template #default="{ row }">
          <button
            type="button"
            class="combination-row-select"
            :data-testid="`combination-row-select-${row.id}`"
            :aria-pressed="row.id === activeId"
            @click.stop="emit('select', row.id)"
          >
            <CombinationKindBadge v-if="row.kind" :kind="row.kind" />
            <span class="combination-row-name">{{ row.name }}</span>
          </button>
        </template>
      </el-table-column>
      <el-table-column label="批次目录" min-width="150">
        <template #default="{ row }">
          <span class="combination-batch-name" :title="row.batch_name || undefined">
            {{ row.kind === 'batch' ? row.batch_name : '—' }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="文件数" width="90" align="right">
        <template #default="{ row }">
          <span class="combination-file-count">{{ row.file_count }}</span>
        </template>
      </el-table-column>
    </el-table>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DataCombination } from '../../../../types'
import CombinationKindBadge from './CombinationKindBadge.vue'

type CombinationRow = {
  key: string
  id: number
  name: string
  kind: DataCombination['kind']
  batch_name: string
  file_count: number
}

const props = defineProps<{
  combinations: DataCombination[]
  activeId: number | null
}>()

const emit = defineEmits<{
  select: [id: number]
}>()

const rows = computed<CombinationRow[]>(() =>
  props.combinations.map((combination) => ({
    key: `combination-${combination.id}`,
    id: combination.id,
    name: combination.name,
    kind: combination.kind,
    batch_name: combination.batch_name,
    file_count: combination.file_count,
  })),
)

function onRowClick(row: CombinationRow) {
  emit('select', row.id)
}
</script>

<style scoped>
.combination-manage-panel {
  min-width: 0;
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  box-shadow: var(--shadow-sm);
}

.combination-manage-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-3);
  min-height: var(--p-space-12);
  padding: var(--p-space-3) var(--p-space-4);
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
  border-bottom: 1px solid var(--border);
}

.combination-manage-header h3 {
  margin: 0;
  color: var(--text);
  font-size: var(--p-fs-base);
  font-weight: var(--p-fw-bold);
}

.combination-manage-header p,
.combination-manage-count {
  margin: var(--p-space-1) 0 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.combination-manage-count {
  margin: 0;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.combination-row-select {
  display: flex;
  align-items: center;
  gap: var(--p-space-2);
  width: 100%;
  min-width: 0;
  padding: 0 0 0 var(--p-space-2);
  color: var(--text);
  background: transparent;
  border: 0;
  border-left: 3px solid transparent;
  border-radius: var(--p-radius-sm);
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.combination-row-select[aria-pressed='true'] {
  border-left-color: var(--brand);
  background: color-mix(in srgb, var(--brand) 8%, transparent);
}

.combination-row-select:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.combination-row-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.combination-row-select[aria-pressed='true'] .combination-row-name {
  color: var(--brand);
  font-weight: var(--p-fw-bold);
}

.combination-batch-name {
  display: block;
  overflow: hidden;
  color: var(--text-2);
  font-family: var(--font-mono);
  font-size: var(--p-fs-dense);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.combination-file-count {
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
</style>
