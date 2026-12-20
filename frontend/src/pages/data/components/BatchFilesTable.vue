<template>
  <div class="batch-files-table">
    <el-table
      :data="files"
      :row-key="(row: any) => row.id"
      size="small"
      scrollbar-always-on
      max-height="420"
      style="width: 100%"
      :row-class-name="() => 'batch-file-row'"
      @selection-change="onSelectionChange"
    >
      <el-table-column v-if="mode !== 'combination'" type="selection" width="40" align="center" />
      <el-table-column label="文件名" min-width="480">
        <template #default="{ row }">
          <div class="bf-file">
            <div class="bf-file-main">
              <span v-if="row.status !== 'ready'" class="bf-error" title="解析失败或未就绪">
                <el-icon :size="13"><WarningFilled /></el-icon>
              </span>
              <el-icon class="bf-file-icon" aria-hidden="true"><Document /></el-icon>
              <span
                class="batch-filename"
                :class="{ 'is-active': row.id === activeFileId, 'batch-filename-wrap': wrapFilename }"
                :title="fileTitle(row)"
                @click="emit('file-selected', row.id)"
              >{{ row.filename }}</span>
            </div>
            <div v-if="hasRowMeta(row)" class="bf-file-meta">
              <el-tag v-if="row.stage" size="small" type="primary" effect="plain">{{ row.stage }}</el-tag>
              <el-tag v-if="row.product_code" size="small" type="info" effect="plain">{{ row.product_code }}</el-tag>
              <span v-if="row.program_name" class="bf-meta-program" :title="row.program_name">{{ row.program_name }}</span>
              <span v-if="showSubBatch" class="bf-meta-fact">
                <span class="bf-meta-key">子批次</span>{{ row.sub_batch || '—' }}
              </span>
              <span
                v-if="mode !== 'combination'"
                class="bf-meta-fact"
                :class="{ 'bf-empty': !dataDateOf(row) }"
                :title="dataDateOf(row) ? `从文件名解析：${row.filename}` : ''"
              >
                <span class="bf-meta-key">测试日期</span>{{ dataDateOf(row) || '—' }}
              </span>
              <FileTagsCell
                v-if="hasVisibleTags(row)"
                :row="row"
                :show-close="false"
                :hidden-managed-tags="sharedManagedTags"
                class="bf-tags"
              />
            </div>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="行列" min-width="96" align="right" sortable :sort-method="sortByRows">
        <template #default="{ row }">
          <span v-if="Number(row.row_count) === 0" class="bf-zero-rows" title="解析行数为 0（可能为空文件）">
            <el-icon :size="12"><WarningFilled /></el-icon>
          </span>
          <span class="mono num-text">{{ row.row_count }}×{{ row.col_count }}</span>
        </template>
      </el-table-column>
      <el-table-column label="大小" min-width="84" align="right" sortable :sort-method="sortBySize">
        <template #default="{ row }">
          <span class="mono num-text">{{ formatSize(row.file_size) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" :width="actionWidth" align="center" fixed="right">
        <template #default="{ row }">
          <div class="bf-actions">
            <el-tooltip content="查看" placement="top">
              <el-button
                text
                circle
                size="small"
                aria-label="查看"
                data-testid="batch-file-action-view"
                @click.stop="emit('file-selected', row.id)"
              ><el-icon><View /></el-icon></el-button>
            </el-tooltip>
            <el-tooltip
              v-if="showRemoveButton && (mode !== 'combination' || combinationId !== null)"
              :content="removeLabel"
              placement="top"
            >
              <el-button
                text
                circle
                size="small"
                type="warning"
                :aria-label="removeLabel"
                data-testid="batch-file-action-remove"
                @click.stop="onRemoveClick(row)"
              ><el-icon><Remove /></el-icon></el-button>
            </el-tooltip>
          </div>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { Document, Remove, View, WarningFilled } from '@element-plus/icons-vue'
import type { DataFile } from '../../../types'
import { formatSize } from '../../../utils/format'
import { getFilenameWrap } from '../../../utils/filenameWrap'
import FileTagsCell from './FileTagsCell.vue'

const props = withDefaults(defineProps<{
  files: DataFile[]
  activeFileId?: number
  mode?: 'batch' | 'combination'
  combinationId?: number | null
  combinationKind?: 'lab' | 'batch' | null
  showRemoveButton?: boolean
  /** 已在分组头展示的共享系统标签；行内 FileTagsCell 不再重复渲染这些标签 */
  sharedManagedTags?: string[]
}>(), {
  mode: 'batch',
  combinationId: null,
  combinationKind: null,
  showRemoveButton: true,
  sharedManagedTags: () => [],
})

const emit = defineEmits<{
  'file-selected': [id: number]
  'selection-change': [ids: number[]]
  'remove-one': [row: DataFile]
  'remove-combination': [row: DataFile]
}>()

// 文件名显示跟随系统设置 filename_wrap（默认开启；设置页「表格设置」统一控制）
const wrapFilename = ref(true)
onMounted(async () => {
  wrapFilename.value = await getFilenameWrap()
})

const removeLabel = computed(() => (props.mode === 'combination' ? '解除组合' : '移出'))

// 2 颗 24px 圆钮 + 2px 间距 + 单元格内边距取 84；只有「查看」一颗时取 60（表头「操作」定下限）
const actionWidth = computed(() => {
  if (props.mode !== 'combination') return 84
  return props.showRemoveButton && props.combinationId !== null ? 84 : 60
})

/** 普通组合的扁平文件表不出现子批次（无批次维度）；批次组合/来源批次保留 */
const showSubBatch = computed(() => (
  props.mode !== 'combination' || props.combinationKind !== 'lab'
))

function dataDateOf(row: DataFile) {
  return (row as DataFile & { data_date?: string }).data_date
}

function hiddenManagedKeys() {
  return new Set(
    (props.sharedManagedTags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean),
  )
}

function hasVisibleTags(row: DataFile) {
  if ((row.tags ?? []).some((tag) => tag.trim())) return true
  const hidden = hiddenManagedKeys()
  return (row.managed_tags ?? []).some((tag) => {
    const key = tag.trim().toLowerCase()
    return !!key && !hidden.has(key)
  })
}

function hasRowMeta(row: DataFile) {
  return Boolean(
    row.stage
    || row.product_code
    || row.program_name
    || showSubBatch.value
    || props.mode !== 'combination'
    || hasVisibleTags(row),
  )
}

function onSelectionChange(rows: any[]) {
  emit('selection-change', rows.map((r) => r.id))
}

function onRemoveClick(row: DataFile) {
  if (props.mode === 'combination') {
    emit('remove-combination', row)
    return
  }
  emit('remove-one', row)
}

function fileTitle(row: DataFile) {
  const tags = [...(row.tags ?? []), ...(row.managed_tags ?? [])]
  const dataDate = dataDateOf(row)
  const lines = [row.filename]
  if (dataDate) lines.push(`测试日期: ${dataDate}`)
  if (tags.length) lines.push(`标签: ${tags.join(', ')}`)
  return lines.join('\n')
}

/** 页内排序：大小（file_size） */
function sortBySize(a: DataFile, b: DataFile) {
  return (Number(a.file_size) || 0) - (Number(b.file_size) || 0)
}

/** 页内排序：行列（row_count×col_count 乘积） */
function sortByRows(a: DataFile, b: DataFile) {
  return (Number(a.row_count) || 0) * (Number(a.col_count) || 0)
    - (Number(b.row_count) || 0) * (Number(b.col_count) || 0)
}
</script>

<style scoped>
.batch-files-table {
  min-width: 0;
  overflow: hidden;
}

.batch-files-table :deep(.el-table) {
  font-size: var(--p-fs-dense);
}

.batch-files-table :deep(.el-table__header th.el-table__cell) {
  padding: 6px 0;
  font-size: var(--p-fs-dense);
  font-weight: var(--p-fw-semibold);
}

.batch-files-table :deep(.el-table__body td.el-table__cell) {
  padding: 6px 0;
}

.bf-file {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.bf-file-main {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  min-width: 0;
}

.bf-file-icon {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--text-2);
  font-size: var(--p-fs-base);
}

.bf-error {
  display: inline-flex;
  flex-shrink: 0;
  color: var(--error);
}

.bf-file-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  min-width: 0;
  padding-left: 19px;
}

.bf-file-meta :deep(.el-tag) {
  margin: 0;
}

.bf-meta-program {
  max-width: 220px;
  overflow: hidden;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bf-meta-fact {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.bf-meta-key {
  color: var(--text-3);
  font-size: var(--p-fs-micro);
}

.bf-tags {
  min-width: 0;
}

.batch-filename {
  max-width: 100%;
  overflow: hidden;
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-medium);
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.batch-filename-wrap {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: normal;
  word-break: break-all;
}

.batch-filename:hover {
  color: var(--brand);
}

.batch-filename.is-active {
  color: var(--brand);
  font-weight: 600;
}

.bf-zero-rows {
  display: inline-flex;
  margin-right: 4px;
  color: var(--warn);
  vertical-align: middle;
}

.bf-empty {
  color: var(--text-3);
}

.bf-actions {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
}

.bf-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.mono {
  font-family: var(--font-mono);
}

.num-text {
  color: var(--text);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
