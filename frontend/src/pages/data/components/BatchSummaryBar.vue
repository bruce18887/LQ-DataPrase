<template>
  <div class="batch-summary">
    <span class="summary-item">
      <span class="summary-label">批次</span>
      <strong class="summary-value">{{ batchCount }}</strong>
    </span>
    <span class="summary-item">
      <span class="summary-label">文件</span>
      <strong class="summary-value">{{ fileCount }}</strong>
    </span>
    <span class="summary-item">
      <span class="summary-label">总大小</span>
      <strong class="summary-value mono">{{ formatSize(totalSize) }}</strong>
    </span>
    <span v-if="pendingDirs > 0" class="summary-item summary-warning">
      <span class="summary-label">待导入目录</span>
      <strong class="summary-value">{{ pendingDirs }}</strong>
    </span>
    <el-button size="small" text class="summary-refresh" @click="emit('refresh')">
      <el-icon aria-hidden="true"><Refresh /></el-icon><span>刷新</span>
    </el-button>
  </div>
</template>

<script setup lang="ts">
import { Refresh } from '@element-plus/icons-vue'
import { formatSize } from '../../../utils/format'

defineProps<{
  batchCount: number
  fileCount: number
  totalSize: number
  pendingDirs: number
}>()

const emit = defineEmits<{
  refresh: []
}>()
</script>

<style scoped>
.batch-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.summary-item {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  padding: 2px 8px;
  white-space: nowrap;
  background: var(--bg-2);
  border-radius: 10px;
}

.summary-label {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.summary-value {
  color: var(--text);
  font-size: var(--p-fs-dense);
  font-weight: var(--p-fw-semibold);
  font-variant-numeric: tabular-nums;
}

.summary-warning {
  background: color-mix(in srgb, var(--warn) 10%, transparent);
}

.summary-warning .summary-label,
.summary-warning .summary-value {
  color: var(--warn);
}

.summary-refresh {
  color: var(--text-2);
}

.summary-refresh:hover {
  color: var(--brand);
}

.mono {
  font-family: var(--font-mono);
}
</style>
