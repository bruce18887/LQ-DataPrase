<template>
  <el-dialog
    :model-value="visible"
    title="选择存量文件归组"
    width="900px"
    :close-on-click-modal="false"
    @update:model-value="emit('update:visible', $event)"
    @closed="reset"
  >
    <div class="existing-filters">
      <el-input
        v-model="search"
        data-testid="existing-search"
        clearable
        placeholder="按文件名搜索"
      />
      <span class="selected-count" data-testid="existing-selected-count">已精确选择 {{ selectedIds.size }} 个文件</span>
    </div>

    <el-table
      ref="tableRef"
      :data="filteredFiles"
      row-key="id"
      max-height="360"
      @selection-change="onSelectionChange"
    >
      <el-table-column type="selection" width="44" reserve-selection />
      <el-table-column label="文件名" min-width="210">
        <template #default="{ row }">
          <span class="file-name" :title="row.filename">{{ row.filename }}</span>
        </template>
      </el-table-column>
      <el-table-column label="当前手动标签" min-width="130">
        <template #default="{ row }">
          <FileTagsCell v-if="row.tags?.length" :row="row" :show-close="false" />
          <span v-else>—</span>
        </template>
      </el-table-column>
      <el-table-column label="归组后系统标签预览" min-width="190">
        <template #default>
          <div v-if="targetCombination" class="managed-preview" data-testid="existing-preview">
            <el-tag
              v-for="tag in previewTags()"
              :key="tag"
              size="small"
              type="warning"
              effect="plain"
            >{{ tag }}</el-tag>
          </div>
          <span v-else>选择目标组合后预览</span>
        </template>
      </el-table-column>
    </el-table>

    <div class="existing-target">
      <label>
        <span>目标组合</span>
        <el-select-v2
          v-model="combinationId"
          data-testid="import-combination"
          filterable
          placeholder="选择组合"
          :options="combinationOptions"
        />
      </label>
    </div>
    <template #footer>
      <span class="footer-note">只提交勾选的 {{ selectedIds.size }} 个文件，未勾选文件保持不变。</span>
      <el-button @click="emit('update:visible', false)">取消</el-button>
      <el-button
        type="primary"
        :disabled="combinationId === null || selectedIds.size === 0"
        data-testid="import-submit"
        @click="submit"
      >确认归组（{{ selectedIds.size }}）</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DataCombination, DataFile } from '../../../../types'
import FileTagsCell from '../FileTagsCell.vue'

interface TableSelectionHandle {
  clearSelection: () => void
}

const props = defineProps<{
  visible: boolean
  files: DataFile[]
  combinations: DataCombination[]
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  submit: [payload: { fileIds: number[]; combinationId: number }]
}>()

const tableRef = ref<TableSelectionHandle | null>(null)
const search = ref('')
const combinationId = ref<number | null>(null)
const selectedIds = ref<Set<number>>(new Set())

const combinationOptions = computed(() => props.combinations.map(combo => ({
  value: combo.id,
  label: combo.name,
})))
const targetCombination = computed(() => props.combinations.find(
  combo => combo.id === combinationId.value,
) ?? null)
const filteredFiles = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  return props.files.filter(file => (
    !keyword || file.filename.toLowerCase().includes(keyword)
  ))
})

// 普通组合的系统标签只有组合名：批次号只属于批次语境（2026-11-26 口径）。
function previewTags() {
  return targetCombination.value ? [targetCombination.value.name] : []
}

function onSelectionChange(rows: DataFile[]) {
  selectedIds.value = new Set(rows.map(row => row.id))
}

function reset() {
  search.value = ''
  combinationId.value = null
  selectedIds.value = new Set()
  tableRef.value?.clearSelection()
}

function submit() {
  if (combinationId.value === null || selectedIds.value.size === 0) return
  emit('submit', {
    fileIds: [...selectedIds.value].sort((a, b) => a - b),
    combinationId: combinationId.value,
  })
}

watch(() => props.visible, visible => {
  if (visible) reset()
})
watch(() => props.files, files => {
  const ids = new Set(files.map(file => file.id))
  selectedIds.value = new Set([...selectedIds.value].filter(id => ids.has(id)))
})
</script>

<style scoped>
.existing-filters,
.existing-target {
  display: flex;
  align-items: end;
  flex-wrap: wrap;
  gap: var(--p-space-3);
  margin-bottom: var(--p-space-3);
}

.existing-filters .el-input {
  width: 220px;
}

.selected-count,
.footer-note {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.existing-target {
  margin-top: var(--p-space-4);
}

.existing-target label {
  display: grid;
  gap: var(--p-space-1);
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.existing-target .el-select-v2,
.existing-target .el-input {
  width: 260px;
}

.file-name {
  color: var(--text);
  overflow-wrap: anywhere;
}

.managed-preview {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-space-1);
}

.footer-note {
  margin-right: auto;
}

@media (max-width: 760px) {
  .existing-target label,
  .existing-target .el-select-v2,
  .existing-target .el-input {
    width: 100%;
  }
}
</style>
