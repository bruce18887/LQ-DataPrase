<template>
  <div class="batch-group unregistered">
    <div class="batch-header">
      <span class="batch-name"><el-icon aria-hidden="true"><Folder /></el-icon> {{ dir.name }}</span>
      <span class="batch-count">{{ dir.file_count }} 个文件</span>
      <span class="batch-size">{{ formatSize(dir.total_size) }}</span>
      <el-tag size="small" type="warning" effect="plain" class="batch-flag">待导入</el-tag>
      <div class="batch-spacer" />
      <el-button size="small" type="primary" plain @click="optionsVisible = true" :loading="importing">
        <el-icon aria-hidden="true"><Upload /></el-icon><span>导入</span>
      </el-button>
      <el-button size="small" type="danger" link @click="emit('delete', dir)">
        <el-icon aria-hidden="true"><Delete /></el-icon><span>删除</span>
      </el-button>
    </div>
    <div v-if="dir.preview_files && dir.preview_files.length > 0" class="preview-list">
      <div v-for="p in dir.preview_files" :key="p.name" class="preview-item">
        <span class="preview-name" :title="p.name">{{ p.name }}</span>
        <span class="mono preview-size">{{ formatSize(p.size) }}</span>
      </div>
      <div v-if="dir.preview_files.length < dir.file_count" class="preview-more">
        共 {{ dir.file_count }} 个文件，仅显示前 {{ dir.preview_files.length }} 个
      </div>
    </div>
    <BatchImportOptionsDialog
      v-model:visible="optionsVisible"
      :selected-count="dir.file_count"
      @submit="submitImport"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { Upload, Delete, Folder } from '@element-plus/icons-vue'
import type { BatchDirInfo } from '../../../api/datafiles'
import { formatSize } from '../../../utils/format'
import BatchImportOptionsDialog from './BatchImportOptionsDialog.vue'

const props = defineProps<{
  dir: BatchDirInfo
  importing: boolean
}>()

const emit = defineEmits<{
  import: [payload: { dir: BatchDirInfo; batchNo?: string }]
  delete: [dir: BatchDirInfo]
}>()

const optionsVisible = ref(false)

function submitImport(payload: { batchNo?: string }) {
  emit('import', { dir: props.dir, ...payload })
  optionsVisible.value = false
}
</script>

<style scoped>
.batch-group {
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  box-shadow: var(--shadow-sm);
}

.batch-group.unregistered {
  border-left: 3px solid var(--warn);
}

.batch-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-space-1) var(--p-space-2);
  padding: var(--p-space-2) var(--p-space-3);
  background: color-mix(in srgb, var(--bg-2) 55%, var(--card));
}

.batch-spacer {
  flex: 1;
}

.batch-name {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-semibold);
  overflow-wrap: anywhere;
}

.batch-name .el-icon {
  flex-shrink: 0;
  color: var(--text-2);
}

.batch-count {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.batch-size {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-family: var(--font-mono);
  white-space: nowrap;
}

.batch-flag {
  margin: 0;
}

.preview-list {
  max-height: 220px;
  padding: var(--p-space-2) var(--p-space-3);
  overflow-y: auto;
  border-top: 1px solid var(--border);
}

.preview-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-2);
  padding: 1px 0;
  font-size: var(--p-fs-dense);
  line-height: 1.5;
}

.preview-name {
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-size {
  flex-shrink: 0;
  color: var(--text-3);
  font-size: var(--p-fs-micro);
}

.preview-more {
  padding-top: 2px;
  color: var(--text-3);
  font-size: var(--p-fs-micro);
}

.mono {
  font-family: var(--font-mono);
}
</style>
