<template>
  <div class="row-detail">
    <!-- 显示名（B4）：只改展示、不改磁盘文件名；未改名时整行不出现 -->
    <div v-if="row.display_name" class="detail-row">
      <span class="detail-label">显示名</span>
      <span class="detail-value">{{ row.display_name }}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">完整文件名</span>
      <span class="detail-value mono">{{ row.filename }}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">行列</span>
      <span class="detail-value mono">{{ row.row_count }} × {{ row.col_count }}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">表头 Total</span>
      <span class="detail-value mono">{{ row.declared_row_count ?? '—' }}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">实际行数</span>
      <span class="detail-value mono">
        {{ row.row_count ?? '—' }}
        <span v-if="row.row_count_mismatch" class="mismatch-hint">与表头 Total 不一致</span>
      </span>
    </div>
    <div class="detail-row">
      <span class="detail-label">测试程序</span>
      <span class="detail-value">{{ row.program_name || '—' }}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">所有标签</span>
      <div class="detail-value tag-wrap">
        <el-tag
          v-for="t in (row.tags || [])"
          :key="t"
          closable
          size="small"
          type="info"
          effect="light"
          class="file-tag"
          @close="emit('remove-tag', row, t)"
        >{{ t }}</el-tag>
        <span v-if="!row.tags || row.tags.length === 0" class="empty-text">无标签</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{ row: any }>()
const emit = defineEmits<{ 'remove-tag': [row: any, tag: string] }>()
</script>

<style scoped>
.row-detail {
  padding: 12px 24px 16px 56px;
  background: var(--bg-2);
  border-radius: 6px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 6px 8px;
}
.detail-row {
  display: flex;
  gap: 16px;
  align-items: flex-start;
  min-height: 20px;
}
.detail-label {
  flex-shrink: 0;
  width: 96px;
  font-size: var(--p-fs-dense);
  color: var(--text-3);
  padding-top: 1px;
}
.detail-value {
  flex: 1;
  font-size: var(--p-fs-small);
  color: var(--text);
  word-break: break-all;
  line-height: 1.5;
}
.detail-value.tag-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.mono {
  font-family: var(--font-mono);
  font-size: var(--p-fs-dense);
  color: var(--text-2);
}
/* 行数校验提示：走语义 warning token（dark/light 各带取值） */
.mismatch-hint {
  margin-left: 8px;
  color: var(--warn);
}
.empty-text {
  color: var(--text-3);
}
</style>
