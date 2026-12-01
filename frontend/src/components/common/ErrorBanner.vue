<template>
  <!-- 请求失败横幅（指南 §10.8 四色横幅）：失败必须说清「哪块数据、为什么、
       怎么办」，并与「没有数据」的空态区分开。 -->
  <div class="error-banner" role="alert" data-testid="error-banner">
    <el-icon class="eb-icon" aria-hidden="true"><CircleCloseFilled /></el-icon>
    <div class="eb-body">
      <div class="eb-title">{{ title }}</div>
      <div class="eb-msg">{{ message }}</div>
    </div>
    <el-button
      v-if="showRetry"
      size="small"
      type="primary"
      plain
      data-testid="error-banner-retry"
      @click="emit('retry')"
    >
      <el-icon><RefreshRight /></el-icon><span>重试</span>
    </el-button>
  </div>
</template>

<script setup lang="ts">
import { CircleCloseFilled, RefreshRight } from '@element-plus/icons-vue'

withDefaults(defineProps<{
  message: string
  title?: string
  showRetry?: boolean
}>(), {
  title: '数据加载失败',
  showRetry: true,
})

const emit = defineEmits<{ retry: [] }>()
</script>

<style scoped>
.error-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  margin-bottom: 12px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--error) 40%, transparent);
  background: color-mix(in srgb, var(--error) 10%, transparent);
}

/* 图标换成 SVG 后靠 currentColor 取色：原先 ⛔ 自带红色，
   不补这一句它就会跟着正文色走，把「这是失败横幅」的语义丢掉。 */
.eb-icon {
  font-size: var(--p-fs-base);
  line-height: 1;
  color: var(--error);
}

.eb-body {
  flex: 1;
  min-width: 0;
}

.eb-title {
  font-size: var(--p-fs-dense);
  font-weight: 700;
  color: var(--error-2);
}

.eb-msg {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  word-break: break-all;
}
</style>
