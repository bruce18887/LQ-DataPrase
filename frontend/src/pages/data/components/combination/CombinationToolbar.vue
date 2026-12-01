<template>
  <section class="combination-detail-panel" data-testid="combination-detail-panel">
    <header class="combination-detail-header">
      <div class="combination-detail-heading">
        <span class="combination-detail-label">当前组合</span>
        <div class="combination-detail-title">
          <CombinationKindBadge v-if="activeCombination" :kind="activeCombination.kind" />
          <strong
            v-if="activeCombination"
            class="combination-current-name"
            data-testid="combination-current-name"
          >{{ activeCombination.name }}</strong>
          <strong v-else class="combination-current-name">未选择组合</strong>
        </div>
        <p v-if="activeCombination?.kind === 'batch'" class="combination-detail-meta">
          批次目录：{{ activeCombination.batch_name }}
        </p>
        <p v-else-if="activeCombination" class="combination-detail-meta">
          实验室数据分组
        </p>
        <p v-else class="combination-detail-meta" data-testid="combination-detail-empty">
          从左侧选择组合，或新建普通组合
        </p>
      </div>
      <div v-if="activeCombination" class="combination-scope-stat">
        <span class="combination-scope-count" data-testid="combination-scope-count">{{ total }} 个文件</span>
        <span class="combination-scope-label">当前范围</span>
      </div>
    </header>

    <div class="combination-detail-actions">
      <!-- 2026-11-30 Task 7：重命名是可逆的行内动作 ⇒ 图标化（文案进 aria-label + tooltip），
           `:disabled="!activeCombination"` 时由 ActionTip 兜住禁用态的说明；
           删除组合是破坏性确认位（计划 §5 D 档）⇒ 加图标、**保留文字**。 -->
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
        data-testid="combination-delete"
        @click="emit('delete')"
      >
        <el-icon><Delete /></el-icon> 删除组合
      </el-button>
    </div>

    <div v-if="activeCombination && total > 0" class="combination-report-actions">
      <span class="combination-report-label">用当前组合打开</span>
      <!-- Gage 用 SetUp（与「数据修复 / Buyoff」已占的 Tools 区分开，约束 5 语义唯一） -->
      <el-tooltip content="Gage 配置" placement="top">
        <el-button
          text circle size="small" aria-label="Gage 配置" data-testid="combination-open-gage"
          @click="emit('open-report', 'gage')"
        ><el-icon><SetUp /></el-icon></el-button>
      </el-tooltip>
      <el-tooltip content="Buyoff 配置" placement="top">
        <el-button
          text circle size="small" aria-label="Buyoff 配置" data-testid="combination-open-buyoff"
          @click="emit('open-report', 'buyoff')"
        ><el-icon><Tools /></el-icon></el-button>
      </el-tooltip>
    </div>

    <div v-if="isBatchActive" class="combination-batch-notice" role="note">
      <el-icon :size="14"><InfoFilled /></el-icon>
      <span>批次组合的文件由批次导入维护，不能在组合页单文件上传或归组。</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Delete, EditPen, InfoFilled, SetUp, Tools } from '@element-plus/icons-vue'
import ActionTip from '../../../../components/common/ActionTip.vue'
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
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  box-shadow: var(--shadow-sm);
}

.combination-detail-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-space-4);
  padding: var(--p-space-4);
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
  border-bottom: 1px solid var(--border);
}

.combination-detail-heading {
  min-width: 0;
}

.combination-detail-label,
.combination-scope-label,
.combination-report-label {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.combination-detail-label {
  font-weight: var(--p-fw-semibold);
}

.combination-detail-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-space-2);
  margin-top: var(--p-space-1);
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
  justify-items: end;
  gap: var(--p-space-1);
  flex-shrink: 0;
}

.combination-scope-count {
  color: var(--text);
  font-size: var(--p-fs-title);
  font-weight: var(--p-fw-bold);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.combination-detail-actions,
.combination-report-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-space-2);
  padding: var(--p-space-3) var(--p-space-4);
}

.combination-detail-actions {
  border-bottom: 1px solid var(--border);
}

.combination-report-actions {
  justify-content: flex-end;
}

.combination-report-label {
  margin-right: var(--p-space-1);
}

.combination-batch-notice {
  display: flex;
  align-items: flex-start;
  gap: var(--p-space-2);
  margin: var(--p-space-3) var(--p-space-4) var(--p-space-4);
  padding: var(--p-space-2) var(--p-space-3);
  color: var(--info);
  background: color-mix(in srgb, var(--info) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--info) 40%, transparent);
  border-radius: var(--p-radius-md);
  font-size: var(--p-fs-dense);
  line-height: var(--leading-normal);
}

.combination-batch-notice .el-icon {
  flex-shrink: 0;
  margin-top: 2px;
}

@media (max-width: 560px) {
  .combination-detail-header {
    align-items: stretch;
    flex-direction: column;
  }

  .combination-scope-stat {
    justify-items: start;
  }

  .combination-detail-actions,
  .combination-report-actions {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
