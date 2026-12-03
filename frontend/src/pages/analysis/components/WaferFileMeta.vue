<template>
  <div class="wafer-file-meta" data-wafer-file-meta>
    <div class="wfm-name" :title="fileDisplayName(meta)">{{ fileDisplayName(meta) }}</div>
    <div class="wfm-fields">
      <span class="wfm-field"><b>测试日期</b>{{ meta.testDate }}</span>
      <span class="wfm-field"><b>测试总时间</b>{{ meta.totalTestTime }}</span>
      <span class="wfm-field"><b>程序名</b>{{ meta.programName }}</span>
      <span class="wfm-field"><b>Lot</b>{{ meta.lotId }}</span>
      <span class="wfm-field"><b>操作员</b>{{ meta.operator }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { WaferFileMetaInfo } from '../../../utils/wafer-meta'
import { fileDisplayName } from '../../../utils/fileName'

// display_name 由父级在组件边界补进 meta（wafer-meta 投影不扩类型）：非空则显示名优先。
defineProps<{ meta: WaferFileMetaInfo & { display_name?: string | null } }>()
</script>

<style scoped>
/* 图表卡顶部的文件信息条：只用 token，dark/light 双主题生效 */
.wafer-file-meta {
  padding: 0 4px 8px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--border-2);
}
.wfm-name {
  margin-bottom: 4px;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: var(--p-fs-dense);
  color: var(--text);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wfm-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}
.wfm-field {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  white-space: nowrap;
}
.wfm-field b {
  font-weight: 500;
  color: var(--text-3);
}
</style>
