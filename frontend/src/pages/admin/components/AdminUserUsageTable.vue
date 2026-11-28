<template>
  <el-card class="admin-usage-card" shadow="never" data-testid="admin-files-user-usage">
    <template #header>
      <div class="admin-usage-card__head">
        <span class="admin-usage-card__title">全部用户存储占用</span>
        <span class="admin-usage-card__hint">点击一行查看该用户文件（仅启用账号）</span>
      </div>
    </template>
    <el-table
      v-loading="loading"
      :data="rows"
      data-testid="admin-usage-table"
      row-key="id"
      max-height="260"
      :row-class-name="rowClassName"
      @row-click="onRowClick"
    >
      <el-table-column label="用户" min-width="200">
        <template #default="{ row }">
          <span class="admin-usage-user">{{ row.username }}</span>
          <span v-if="row.display_name" class="admin-usage-display">（{{ row.display_name }}）</span>
        </template>
      </el-table-column>
      <el-table-column label="角色" width="110">
        <template #default="{ row }">{{ roleLabel(row.role) }}</template>
      </el-table-column>
      <el-table-column label="数据体积" width="130" align="right">
        <template #default="{ row }">{{ usageBytesText(row.usage?.bytes) }}</template>
      </el-table-column>
      <el-table-column label="作业产物体积" width="140" align="right">
        <template #default="{ row }">{{ usageBytesText(row.usage?.jobs_bytes) }}</template>
      </el-table-column>
      <el-table-column label="总占用" width="130" align="right">
        <template #default="{ row }">
          <strong class="admin-usage-total">{{ usageBytesText(row.usage?.total_bytes) }}</strong>
        </template>
      </el-table-column>
      <template #empty>
        <span v-if="error" class="admin-usage-empty">用户占用加载失败，请点「刷新」重试</span>
        <span v-else-if="!loading" class="admin-usage-empty">暂无启用账号</span>
      </template>
    </el-table>
  </el-card>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import type { AdminUserUsage } from '../../../api/adminFiles'
import { usageBytesText } from '../../../utils/diskUsage'
import { roleLabel } from '../../../utils/roleLabel'
import { sortUsersByUsage } from '../../../utils/adminFileStats'

const props = withDefaults(defineProps<{
  users: AdminUserUsage[]
  loading?: boolean
  error?: boolean
  selectedId?: number | null
}>(), { loading: false, error: false, selectedId: null })

const emit = defineEmits<{ select: [id: number] }>()

const rows = computed(() => sortUsersByUsage(props.users))

function rowClassName({ row }: { row: AdminUserUsage }): string {
  return row.id === props.selectedId ? 'is-selected-user' : ''
}

function onRowClick(row: AdminUserUsage) {
  emit('select', row.id)
}
</script>

<style scoped>
.admin-usage-card {
  margin-bottom: var(--p-space-3);
}

.admin-usage-card__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--p-space-3);
}

.admin-usage-card__title {
  color: var(--text);
  font-weight: 600;
}

.admin-usage-card__hint,
.admin-usage-display,
.admin-usage-empty {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.admin-usage-user {
  color: var(--text);
  font-weight: 500;
}

.admin-usage-total {
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

:deep(.el-table__row) {
  cursor: pointer;
}

:deep(.el-table__row.is-selected-user > td) {
  background: color-mix(in srgb, var(--brand) 10%, transparent);
}
</style>
