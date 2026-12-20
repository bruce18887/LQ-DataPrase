<template>
  <header class="combination-page-header">
    <div class="combination-toolbar">
      <div class="combination-toolbar__left">
        <span class="section-title">
          <el-icon aria-hidden="true"><Collection /></el-icon> 组合列表
        </span>
        <section class="combination-summary" data-testid="combination-summary" aria-label="组合统计">
          <span class="combination-summary__item">
            <span class="combination-summary__label">组合总数</span>
            <strong class="combination-summary__value">{{ stats.total }}</strong>
          </span>
          <span class="combination-summary__item">
            <span class="combination-summary__label">批次组合</span>
            <strong class="combination-summary__value">{{ stats.batch }}</strong>
          </span>
          <span class="combination-summary__item">
            <span class="combination-summary__label">组合内文件</span>
            <strong class="combination-summary__value">{{ stats.files }}</strong>
          </span>
          <span class="combination-summary__item">
            <span class="combination-summary__label">未分组单文件</span>
            <strong class="combination-summary__value">{{ stats.ungrouped }}</strong>
          </span>
        </section>
      </div>
      <div class="combination-toolbar__right">
        <div class="combination-control-bar">
          <div class="combination-view-tabs" role="tablist" aria-label="组合管理视图">
            <button
              v-for="tab in viewTabs"
              :key="tab.key"
              type="button"
              role="tab"
              :aria-selected="activeView === tab.key"
              :class="['combination-view-tab', { 'is-active': activeView === tab.key }]"
              :data-testid="`combination-view-${tab.key}`"
              @click="emit('update:activeView', tab.key)"
            >{{ tab.label }}</button>
          </div>
          <span class="combination-control-divider" aria-hidden="true" />
          <div class="combination-actions" role="group" aria-label="组合操作">
            <el-button
              text
              size="small"
              class="combination-action"
              :disabled="stats.ungrouped === 0"
              data-testid="combination-existing"
              @click="emit('existing')"
            >
              <el-icon aria-hidden="true"><FolderAdd /></el-icon><span>存量归组（{{ stats.ungrouped }}）</span>
            </el-button>
            <el-button
              text
              size="small"
              class="combination-action combination-action--primary"
              data-testid="combination-create"
              @click="emit('create')"
            >
              <el-icon aria-hidden="true"><Plus /></el-icon><span>新建普通组合</span>
            </el-button>
          </div>
        </div>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { Collection, FolderAdd, Plus } from '@element-plus/icons-vue'
import type { CombinationStats } from './combinationStats'

type CombinationPageView = 'combinations' | 'sources'

defineProps<{
  stats: CombinationStats
  activeView: CombinationPageView
}>()

const emit = defineEmits<{
  create: []
  existing: []
  'update:activeView': [view: CombinationPageView]
}>()

const viewTabs: Array<{ key: CombinationPageView; label: string }> = [
  { key: 'combinations', label: '组合' },
  { key: 'sources', label: '批次来源（ZIP / SFTP）' },
]
</script>

<style scoped>
.combination-page-header {
  margin-bottom: var(--p-space-4);
}

.combination-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-space-2) var(--p-space-3);
  min-width: 0;
}

.combination-toolbar__left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-space-2) var(--p-space-3);
  min-width: 0;
}

.section-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
  font-size: var(--p-fs-base);
  font-weight: var(--p-fw-semibold);
  white-space: nowrap;
}

.section-title .el-icon {
  color: var(--text-2);
  font-size: var(--p-fs-base);
}

.combination-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.combination-summary__item {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  padding: 2px 8px;
  white-space: nowrap;
  background: var(--bg-2);
  border-radius: 10px;
}

.combination-summary__label {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.combination-summary__value {
  color: var(--text);
  font-size: var(--p-fs-dense);
  font-weight: var(--p-fw-semibold);
  font-variant-numeric: tabular-nums;
}

.combination-toolbar__right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-space-2);
  margin-left: auto;
}

.combination-control-bar {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  box-sizing: border-box;
  height: 32px;
  padding: 2px;
  background: var(--bg-2);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-md);
}

.combination-view-tabs,
.combination-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.combination-control-divider {
  flex-shrink: 0;
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: var(--border-2);
}

.combination-actions :deep(.el-button) {
  height: 26px;
  margin-left: 0;
  padding: 0 10px;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-weight: var(--p-fw-medium);
  background: transparent;
  border: 0;
  border-radius: var(--p-radius-sm);
  transition: background-color 0.15s ease, color 0.15s ease;
}

.combination-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.combination-actions :deep(.el-button:hover:not(.is-disabled)) {
  color: var(--text);
  background: color-mix(in srgb, var(--card) 55%, transparent);
}

.combination-actions :deep(.el-button.is-disabled) {
  color: var(--text-3);
  background: transparent;
  opacity: 1;
}

.combination-actions :deep(.combination-action--primary) {
  color: var(--on-brand);
  font-weight: var(--p-fw-semibold);
  background: var(--grad-brand);
}

.combination-actions :deep(.combination-action--primary:hover:not(.is-disabled)) {
  color: var(--on-brand);
  background: var(--grad-brand);
  filter: brightness(1.04);
}

.combination-actions :deep(.el-button:focus-visible) {
  outline: 2px solid var(--brand);
  outline-offset: 1px;
}

.combination-view-tab {
  height: 26px;
  padding: 0 10px;
  color: var(--text-2);
  font: inherit;
  font-size: var(--p-fs-dense);
  font-weight: var(--p-fw-medium);
  white-space: nowrap;
  background: transparent;
  border: 0;
  border-radius: var(--p-radius-sm);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.combination-view-tab:hover {
  color: var(--text);
  background: color-mix(in srgb, var(--card) 55%, transparent);
}

.combination-view-tab.is-active {
  color: var(--brand);
  font-weight: var(--p-fw-semibold);
  background: var(--card);
  box-shadow: var(--shadow-sm);
}

.combination-view-tab:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 1px;
}

@media (max-width: 900px) {
  .combination-toolbar {
    align-items: flex-start;
  }

  .combination-toolbar__right {
    margin-left: 0;
  }
}
</style>
