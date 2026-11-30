<template>
  <div class="step-card">
    <div class="step-header">
      <span class="step-number">4</span>
      <span class="step-title">导出</span>
      <span v-if="!hasParams" class="step-hint">请先完成步骤 1 选择参数</span>
    </div>
    <div class="step-body">
      <div class="sigma-group">
        <span class="sigma-label">Sigma 范围</span>
        <el-select :model-value="sigma" size="small" class="sigma-select" aria-label="选择Sigma范围" @update:model-value="$emit('update:sigma', $event)">
          <el-option :value="3" label="3 Sigma" />
          <el-option :value="4" label="4 Sigma" />
          <el-option :value="6" label="6 Sigma" />
        </el-select>
        <el-button :disabled="!hasParams" :loading="exporting" @click="$emit('export-sigma')">
          导出 Sigma Limit
        </el-button>
      </div>

      <div class="action-spacer" />

      <el-tooltip :disabled="hasParams" content="请先选择要导出的参数" placement="top">
        <el-button type="primary" :disabled="!hasParams" :loading="exporting" @click="$emit('export-batch', 'xlsx')">
          <el-icon aria-hidden="true"><Histogram /></el-icon> 批量导出 Excel
        </el-button>
      </el-tooltip>
      <el-tooltip :disabled="hasParams" content="请先选择要导出的参数" placement="top">
        <el-button :disabled="!hasParams" :loading="exporting" @click="$emit('export-batch', 'pptx')">
          <el-icon aria-hidden="true"><Film /></el-icon> 批量导出 PPT
        </el-button>
      </el-tooltip>
      <JobProgressChip :percent="batchProgress ?? 0" :active="!!batchActive" :queue-position="batchQueuePosition ?? 0" />
    </div>
  </div>
</template>

<script setup lang="ts">
import JobProgressChip from '../../../../components/common/JobProgressChip.vue'
import { Histogram, Film } from '@element-plus/icons-vue'

interface Props {
  sigma: number
  exporting: boolean
  hasParams: boolean
  /** 批量导出走作业：只有这条路径在飞时才显示进度条 */
  batchActive?: boolean
  batchProgress?: number
  /** 批量作业还在队列里时排在我前面的条数（0 = 下一个就轮到我，chip 显示百分比）。 */
  batchQueuePosition?: number
}

defineProps<Props>()
defineEmits<{
  (e: 'update:sigma', value: number): void
  (e: 'export-sigma'): void
  (e: 'export-batch', format: string): void
}>()
</script>

<style scoped>
.step-card {
  background: var(--bg-2);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px 16px;
}

.step-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.step-number {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--brand);
  color: var(--text-inverse);
  font-size: var(--p-fs-dense);
  font-weight: 700;
  flex-shrink: 0;
}

.step-title {
  font-size: var(--p-fs-small);
  font-weight: 600;
  color: var(--text);
}

.step-hint {
  margin-left: auto;
  font-size: var(--p-fs-micro);
  color: var(--warn);
  font-weight: 500;
}

.step-body {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.sigma-group {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sigma-label {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  white-space: nowrap;
}

.sigma-select {
  width: 120px;
}

.action-spacer {
  flex: 1;
}
</style>
