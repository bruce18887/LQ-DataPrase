<template>
  <section class="combination-detail-panel" data-testid="combination-detail-panel">
    <template v-if="activeCombination">
      <header class="combination-detail-header">
        <div class="combination-detail-heading">
          <div class="combination-detail-title">
            <CombinationKindBadge v-if="activeCombination" :kind="activeCombination.kind" />
            <strong
              class="combination-current-name"
              data-testid="combination-current-name"
            >{{ activeCombination.name }}</strong>
          </div>
          <p v-if="activeCombination.kind === 'batch'" class="combination-detail-meta">
            批次目录：{{ activeCombination.batch_name }}
          </p>
          <p v-else class="combination-detail-meta">实验室数据分组</p>
        </div>
        <div class="combination-scope-stat">
          <span class="combination-scope-count" data-testid="combination-scope-count">{{ total }} 个文件</span>
          <span class="combination-scope-label">当前范围</span>
        </div>
      </header>

      <div class="combination-detail-bar">
        <div class="combination-detail-actions">
          <ActionTip label="重命名" :disabled="!activeCombination">
            <el-button
              text circle size="small" aria-label="重命名" data-testid="combination-rename"
              :disabled="!activeCombination" @click="emit('rename')"
            ><el-icon><EditPen /></el-icon></el-button>
          </ActionTip>
          <el-button
            :disabled="!activeCombination"
            type="danger"
            plain
            size="small"
            data-testid="combination-delete"
            @click="emit('delete')"
          >
            <el-icon aria-hidden="true"><Delete /></el-icon><span>删除组合</span>
          </el-button>
        </div>

        <div v-if="total > 0" class="combination-report-actions">
          <span class="combination-report-label">用当前组合打开</span>
          <el-button
            type="primary"
            plain
            size="small"
            data-testid="combination-open-gage"
            @click="emit('open-report', 'gage')"
          ><el-icon aria-hidden="true"><SetUp /></el-icon><span>Gage 配置</span></el-button>
          <el-button
            size="small"
            data-testid="combination-open-buyoff"
            @click="emit('open-report', 'buyoff')"
          ><el-icon aria-hidden="true"><Tools /></el-icon><span>Buyoff 配置</span></el-button>
        </div>
      </div>

      <div v-if="isBatchActive" class="combination-batch-notice" role="note">
        <el-alert
          type="info"
          :closable="false"
          show-icon
          title="批次组合的文件由批次导入维护，不能在组合页单文件上传或归组。"
        />
      </div>
    </template>

    <div
      v-else
      class="combination-detail-empty"
      data-testid="combination-detail-empty"
    >
      <Empty description="从左侧选择一个组合，或点击上方「新建普通组合」开始" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { Delete, EditPen, SetUp, Tools } from '@element-plus/icons-vue'
import ActionTip from '../../../../components/common/ActionTip.vue'
import Empty from '../../../../components/common/Empty.vue'
import type { DataCombination } from '../../../../types'
import CombinationKindBadge from './CombinationKindBadge.vue'

defineProps<{
  activeCombination: DataCombination | null
  total: number
  isBatchActive: boolean
}>()

const emit = defineEmits<{
  rename: []
  delete: []
  'open-report': [kind: 'gage' | 'buyoff']
}>()
</script>

<style scoped>
.combination-detail-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--card);
}

.combination-detail-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-space-4);
  padding: 10px var(--p-space-4);
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
  border-bottom: 1px solid var(--border);
}

.combination-detail-heading {
  min-width: 0;
}

.combination-detail-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-space-2);
}

.combination-current-name {
  min-width: 0;
  color: var(--text);
  font-size: var(--p-fs-lead);
  font-weight: var(--p-fw-bold);
  overflow-wrap: anywhere;
}

.combination-detail-meta {
  margin: var(--p-space-1) 0 0;
  color: var(--text-2);
  font-family: var(--font-mono);
  font-size: var(--p-fs-dense);
  overflow-wrap: anywhere;
}

.combination-scope-stat {
  display: grid;
  flex-shrink: 0;
  gap: 2px;
  justify-items: end;
}

.combination-scope-count {
  color: var(--text);
  font-size: var(--p-fs-title);
  font-weight: var(--p-fw-bold);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.combination-scope-label,
.combination-report-label {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.combination-scope-label {
  font-size: var(--p-fs-micro);
}

.combination-detail-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-space-2) var(--p-space-4);
  padding: var(--p-space-2) var(--p-space-4);
  border-bottom: 1px solid var(--border);
}

.combination-detail-actions,
.combination-report-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-space-2);
}

.combination-report-actions {
  margin-left: auto;
}

.combination-report-label {
  margin-right: var(--p-space-1);
}

.combination-batch-notice {
  padding: var(--p-space-3) var(--p-space-4) 0;
}

.combination-batch-notice :deep(.el-alert) {
  padding: var(--p-space-2) var(--p-space-3);
}

.combination-batch-notice :deep(.el-alert__title) {
  font-size: var(--p-fs-dense);
  line-height: 1.5;
}

.combination-detail-empty {
  padding: var(--p-space-8) var(--p-space-4);
}

@media (max-width: 560px) {
  .combination-detail-header {
    align-items: stretch;
    flex-direction: column;
  }

  .combination-scope-stat {
    justify-items: start;
  }

  .combination-detail-bar {
    align-items: stretch;
    flex-direction: column;
  }

  .combination-detail-actions,
  .combination-report-actions {
    margin-left: 0;
  }
}
</style>
