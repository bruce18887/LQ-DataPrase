<template>
  <div class="combination-files" data-testid="combination-files">
    <!-- 普通组合是扁平分组：不出现「有批次/缺批次」分节与批次号（2026-11-26 口径） -->
    <article v-if="isLabCombination && files.length" class="combination-unbatched-group">
      <header class="combination-group-header">
        <div class="combination-group-title">
          <span class="combination-group-name">文件</span>
          <span v-if="labSharedTags.length" class="combination-group-tags">
            <el-tag
              v-for="tag in labSharedTags"
              :key="tag"
              size="small"
              type="warning"
              effect="plain"
              class="combination-group-tag"
              data-testid="managed-tag"
              title="由组合名/批次号自动维护"
            >
              <el-icon class="combination-group-tag__lock"><Lock /></el-icon>{{ tag }}
            </el-tag>
          </span>
        </div>
        <span class="combination-group-count">{{ files.length }} 个文件</span>
      </header>
      <BatchFilesTable
        :files="files"
        :active-file-id="activeFileId"
        mode="combination"
        :combination-id="combinationId"
        :combination-kind="combinationKind"
        :show-remove-button="showRemoveButton && combinationId !== null"
        :shared-managed-tags="labSharedTags"
        @file-selected="emit('file-selected', $event)"
        @remove-combination="emit('remove-combination', $event)"
      />
    </article>

    <section v-if="!isLabCombination && batchedSections.length" class="combination-file-section">
      <article
        v-for="(group, index) in batchedSections"
        :key="group.key"
        class="combination-batch-group"
      >
        <header class="combination-group-header">
          <div class="combination-group-title">
            <span v-if="index === 0" class="combination-section-kicker">有批次文件</span>
            <span class="combination-group-batch">批次号：{{ group.label }}</span>
            <span v-if="group.tags.length" class="combination-group-tags">
              <el-tag
                v-for="tag in group.tags"
                :key="tag"
                size="small"
                type="warning"
                effect="plain"
                class="combination-group-tag"
                data-testid="managed-tag"
                title="由组合名/批次号自动维护"
              >
                <el-icon class="combination-group-tag__lock"><Lock /></el-icon>{{ tag }}
              </el-tag>
            </span>
          </div>
          <span class="combination-group-count">{{ group.files.length }} 个文件</span>
        </header>
        <BatchFilesTable
          :files="group.files"
          :active-file-id="activeFileId"
          mode="combination"
          :combination-id="combinationId"
          :combination-kind="combinationKind"
          :show-remove-button="showRemoveButton && combinationId !== null"
          :shared-managed-tags="group.tags"
          @file-selected="emit('file-selected', $event)"
          @remove-combination="emit('remove-combination', $event)"
        />
      </article>
    </section>

    <section v-if="!isLabCombination && groups.unbatched.length" class="combination-file-section">
      <div class="combination-unbatched-group">
        <header class="combination-group-header">
          <div class="combination-group-title">
            <span class="combination-section-kicker">{{ combinationName ? '缺批次号的文件' : '未分组文件' }}</span>
            <span class="combination-group-batch">批次号：缺失</span>
            <span v-if="unbatchedSharedTags.length" class="combination-group-tags">
              <el-tag
                v-for="tag in unbatchedSharedTags"
                :key="tag"
                size="small"
                type="warning"
                effect="plain"
                class="combination-group-tag"
                data-testid="managed-tag"
                title="由组合名/批次号自动维护"
              >
                <el-icon class="combination-group-tag__lock"><Lock /></el-icon>{{ tag }}
              </el-tag>
            </span>
          </div>
          <span class="combination-group-count">{{ groups.unbatched.length }} 个文件</span>
        </header>
        <p v-if="combinationName" class="combination-section-hint">
          这些文件没有记录批次号（LotID），不按批次号分组。
        </p>
        <BatchFilesTable
          :files="groups.unbatched"
          :active-file-id="activeFileId"
          mode="combination"
          :combination-id="combinationId"
          :combination-kind="combinationKind"
          :show-remove-button="showRemoveButton && combinationId !== null"
          :shared-managed-tags="unbatchedSharedTags"
          @file-selected="emit('file-selected', $event)"
          @remove-combination="emit('remove-combination', $event)"
        />
      </div>
    </section>

    <el-empty
      v-if="files.length === 0"
      :image-size="64"
      :description="`${combinationName ?? ''}暂无文件，可在文件列表勾选单文件后归组`"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Lock } from '@element-plus/icons-vue'
import type { DataFile } from '../../../../types'
import BatchFilesTable from '../BatchFilesTable.vue'
import { groupCombinationFiles, sharedManagedTags } from './combinationGroups'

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

const labSharedTags = computed(() => sharedManagedTags(props.files))

const unbatchedSharedTags = computed(() => sharedManagedTags(groups.value.unbatched))

const batchedSections = computed(() => groups.value.batched.map((group) => ({
  ...group,
  tags: sharedManagedTags(group.files),
})))
</script>

<style scoped>
.combination-files {
  min-width: 0;
  padding: var(--p-space-3) var(--p-space-4) var(--p-space-4);
}

.combination-file-section + .combination-file-section {
  margin-top: var(--p-space-4);
}

.combination-group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-3);
  min-height: 40px;
  padding: var(--p-space-2) var(--p-space-3);
  background: color-mix(in srgb, var(--bg-2) 55%, var(--card));
  border-bottom: 1px solid var(--border);
}

.combination-group-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-space-1) var(--p-space-2);
  min-width: 0;
}

.combination-section-kicker {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.combination-group-name {
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-semibold);
}

.combination-group-batch {
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-semibold);
  overflow-wrap: anywhere;
}

.combination-group-tags {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}

.combination-group-tag {
  max-width: 100%;
  margin: 0;
}

.combination-group-tag__lock {
  margin-right: 3px;
  font-size: var(--p-fs-micro);
  vertical-align: -1px;
}

.combination-group-count {
  flex-shrink: 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.combination-section-hint {
  margin: 0;
  padding: var(--p-space-2) var(--p-space-3);
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  background: color-mix(in srgb, var(--bg-2) 35%, var(--card));
  border-bottom: 1px solid var(--border);
}

.combination-batch-group,
.combination-unbatched-group {
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-md);
}

.combination-batch-group + .combination-batch-group {
  margin-top: var(--p-space-3);
}
</style>
