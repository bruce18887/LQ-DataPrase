<template>
  <section
    class="combination-manage-panel"
    data-testid="combination-manage-panel"
    aria-label="组合列表"
  >
    <div class="combination-manage-tools">
      <el-input
        v-model="keyword"
        clearable
        placeholder="搜索组合名称或批次名"
        data-testid="combination-search"
      >
        <template #prefix>
          <el-icon><Search /></el-icon>
        </template>
      </el-input>
      <div class="combination-kind-filters" role="group" aria-label="按类型筛选组合">
        <button
          v-for="option in kindOptions"
          :key="option.value"
          type="button"
          :class="['combination-kind-filter', { 'is-active': kind === option.value }]"
          :aria-pressed="kind === option.value"
          :data-testid="`combination-filter-${option.value}`"
          @click="kind = option.value"
        >{{ option.label }} <span class="combination-kind-filter__count">{{ option.count }}</span></button>
      </div>
    </div>

    <div class="combination-list" data-testid="combination-manage-table">
      <Empty
        v-if="combinations.length === 0"
        class="combination-list-empty"
        description="还没有组合，点击上方「新建普通组合」开始"
      />
      <Empty
        v-else-if="filteredRows.length === 0"
        class="combination-list-empty"
        description="没有匹配的组合"
      />
      <button
        v-for="row in filteredRows"
        :key="row.id"
        type="button"
        class="combination-list-row"
        :class="{ 'is-active': row.id === activeId }"
        :aria-pressed="row.id === activeId"
        :data-testid="`combination-row-select-${row.id}`"
        @click="emit('select', row.id)"
      >
        <CombinationKindBadge v-if="row.kind" :kind="row.kind" />
        <span class="combination-row-body">
          <span class="combination-row-name">{{ row.name }}</span>
          <span
            v-if="row.kind === 'batch' && row.batch_name"
            class="combination-row-meta"
            :title="row.batch_name"
          >{{ row.batch_name }}</span>
        </span>
        <span class="combination-file-count" title="文件数">{{ row.file_count }}</span>
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Search } from '@element-plus/icons-vue'
import type { DataCombination } from '../../../../types'
import Empty from '../../../../components/common/Empty.vue'
import CombinationKindBadge from './CombinationKindBadge.vue'
import { filterCombinations, type CombinationKindFilter } from './combinationList'

const props = defineProps<{
  combinations: DataCombination[]
  activeId: number | null
}>()

const emit = defineEmits<{
  select: [id: number]
}>()

const keyword = ref('')
const kind = ref<CombinationKindFilter>('all')

const filteredRows = computed(() => filterCombinations(props.combinations, {
  keyword: keyword.value,
  kind: kind.value,
}))

const kindOptions = computed<Array<{
  value: CombinationKindFilter
  label: string
  count: number
}>>(() => [
  { value: 'all', label: '全部', count: props.combinations.length },
  { value: 'lab', label: '普通', count: countKind('lab') },
  { value: 'batch', label: '批次', count: countKind('batch') },
])

function countKind(value: 'lab' | 'batch') {
  return props.combinations.filter((row) => row.kind === value).length
}
</script>

<style scoped>
.combination-manage-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  box-shadow: var(--shadow-sm);
}

.combination-manage-tools {
  display: grid;
  gap: var(--p-space-2);
  padding: var(--p-space-3);
  border-bottom: 1px solid var(--border);
}

.combination-kind-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.combination-kind-filter {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 24px;
  padding: 1px 8px;
  color: var(--text-2);
  font: inherit;
  font-size: var(--p-fs-dense);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--p-radius-full);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.combination-kind-filter:hover {
  color: var(--text);
  background: var(--bg-2);
}

.combination-kind-filter.is-active {
  color: var(--brand);
  font-weight: var(--p-fw-semibold);
  background: var(--active-bg);
  border-color: color-mix(in srgb, var(--brand) 28%, transparent);
}

.combination-kind-filter__count {
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
}

.combination-kind-filter:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 1px;
}

.combination-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 520px;
  padding: var(--p-space-2);
  overflow-y: auto;
}

.combination-list-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--p-space-2);
  width: 100%;
  min-width: 0;
  padding: var(--p-space-2) var(--p-space-2) var(--p-space-2) var(--p-space-3);
  color: var(--text);
  font: inherit;
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: var(--p-radius-md);
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.combination-list-row:hover {
  background: color-mix(in srgb, var(--bg-2) 70%, transparent);
}

.combination-list-row.is-active {
  background: var(--active-bg);
}

.combination-list-row.is-active::before {
  position: absolute;
  top: 8px;
  bottom: 8px;
  left: 0;
  width: 3px;
  background: var(--brand);
  border-radius: 0 2px 2px 0;
  content: '';
}

.combination-list-row:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: -2px;
}

.combination-list-row :deep(.combination-kind-badge) {
  flex-shrink: 0;
}

.combination-row-body {
  display: grid;
  flex: 1;
  gap: 2px;
  min-width: 0;
}

.combination-row-name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-medium);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.combination-list-row.is-active .combination-row-name {
  color: var(--brand);
  font-weight: var(--p-fw-semibold);
}

.combination-row-meta {
  min-width: 0;
  overflow: hidden;
  color: var(--text-2);
  font-family: var(--font-mono);
  font-size: var(--p-fs-micro);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.combination-file-count {
  flex-shrink: 0;
  min-width: 24px;
  padding: 1px 6px;
  color: var(--text-2);
  font-size: var(--p-fs-micro);
  font-weight: var(--p-fw-semibold);
  font-variant-numeric: tabular-nums;
  text-align: center;
  background: color-mix(in srgb, var(--text-2) 8%, transparent);
  border-radius: var(--p-radius-sm);
}

.combination-list-row.is-active .combination-file-count {
  color: var(--brand);
  background: color-mix(in srgb, var(--brand) 12%, transparent);
}

.combination-list-empty {
  padding: var(--p-space-5) var(--p-space-3);
}

@media (max-width: 1280px) {
  .combination-list {
    max-height: 240px;
  }
}
</style>
