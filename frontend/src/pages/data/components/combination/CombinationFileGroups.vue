<template>
  <div class="combination-files" data-testid="combination-files">
    <!-- 普通组合是扁平分组：不出现「有批次/无批次」分节与批次号（2026-11-26 口径） -->
    <div v-if="isLabCombination && files.length" class="combination-unbatched-group">
      <header class="combination-group-header">
        <div class="combination-group-title">
          <span class="combination-group-name">{{ combinationName }}</span>
        </div>
        <span class="combination-group-count">{{ files.length }} 个文件</span>
      </header>
      <BatchFilesTable
        :files="files"
        :active-file-id="activeFileId"
        mode="combination"
        :combination-id="combinationId"
        :show-remove-button="showRemoveButton && combinationId !== null"
        @file-selected="emit('file-selected', $event)"
        @remove-combination="emit('remove-combination', $event)"
      />
    </div>

    <section v-if="!isLabCombination && groups.batched.length" class="combination-file-section">
      <div class="combination-section-heading">
        <h3>有批次文件</h3>
        <span>{{ batchedCount }} 个文件</span>
      </div>
      <article
        v-for="group in groups.batched"
        :key="group.key"
        class="combination-batch-group"
      >
        <header class="combination-group-header">
          <div class="combination-group-title">
            <span class="combination-group-name">{{ combinationName || '未分组文件' }}</span>
            <span class="combination-group-batch">批次号：{{ group.label }}</span>
          </div>
          <span class="combination-group-count">{{ group.files.length }} 个文件</span>
        </header>
        <BatchFilesTable
          :files="group.files"
          :active-file-id="activeFileId"
          mode="combination"
          :combination-id="combinationId"
          :show-remove-button="showRemoveButton && combinationId !== null"
          @file-selected="emit('file-selected', $event)"
          @remove-combination="emit('remove-combination', $event)"
        />
      </article>
    </section>

    <section v-if="!isLabCombination && groups.unbatched.length" class="combination-file-section">
      <div class="combination-section-heading">
        <h3>{{ combinationName ? '缺批次号的文件' : '未分组文件' }}</h3>
        <span>{{ groups.unbatched.length }} 个文件</span>
      </div>
      <p v-if="combinationName" class="combination-section-hint">
        这些文件没有记录批次号（LotID），不按批次号分组。
      </p>
      <div class="combination-unbatched-group">
        <header class="combination-group-header">
          <div class="combination-group-title">
            <span class="combination-group-name">{{ combinationName || '未分组文件' }}</span>
            <span class="combination-group-batch">批次号：缺失</span>
          </div>
          <span class="combination-group-count">{{ groups.unbatched.length }} 个文件</span>
        </header>
        <BatchFilesTable
          :files="groups.unbatched"
          :active-file-id="activeFileId"
          mode="combination"
          :combination-id="combinationId"
          :show-remove-button="showRemoveButton && combinationId !== null"
          @file-selected="emit('file-selected', $event)"
          @remove-combination="emit('remove-combination', $event)"
        />
      </div>
    </section>

    <el-empty
      v-if="files.length === 0"
      :description="`${combinationName ?? ''}暂无文件，可在文件列表勾选单文件后归组`"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DataFile } from '../../../../types'
import BatchFilesTable from '../BatchFilesTable.vue'
import { groupCombinationFiles } from './combinationGroups'

const props = withDefaults(defineProps<{
  files: DataFile[]
  combinationId: number | null
  combinationName: string | null
  combinationKind?: 'lab' | 'batch' | null
  activeFileId?: number
  showRemoveButton?: boolean
}>(), {
  showRemoveButton: true,
  combinationKind: null,
})

const emit = defineEmits<{
  'file-selected': [id: number]
  'remove-combination': [row: DataFile]
}>()

const isLabCombination = computed(() => props.combinationKind === 'lab')

const groups = computed(() => groupCombinationFiles(props.files))

const batchedCount = computed(() =>
  groups.value.batched.reduce((total, group) => total + group.files.length, 0),
)
</script>

<style scoped>
.combination-files {
  min-width: 0;
}

.combination-file-section + .combination-file-section {
  margin-top: var(--p-space-5);
}

.combination-section-heading,
.combination-group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-3);
}

.combination-section-heading {
  margin-bottom: var(--p-space-2);
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-variant-numeric: tabular-nums;
}

.combination-section-heading h3 {
  margin: 0;
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-semibold);
}

.combination-section-hint {
  margin: 0 0 var(--p-space-2);
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.combination-batch-group,
.combination-unbatched-group {
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-md);
  box-shadow: var(--shadow-sm);
}

.combination-batch-group + .combination-batch-group {
  margin-top: var(--p-space-3);
}

.combination-group-header {
  min-height: var(--p-space-10);
  padding: var(--p-space-2) var(--p-space-3);
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
  border-bottom: 1px solid var(--border);
}

.combination-group-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--p-space-2);
  min-width: 0;
}

.combination-group-name {
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-semibold);
}

.combination-group-batch,
.combination-group-count {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.combination-group-batch {
  font-family: var(--font-mono);
  overflow-wrap: anywhere;
}

.combination-group-count {
  white-space: nowrap;
}
</style>
