<script setup lang="ts">
import { ArrowRight, Bell } from '@element-plus/icons-vue'
import { APP_VERSION } from '../../utils/version'

defineProps<{ detailsUrl: string }>()

const updates = [
  '文件软隐藏与组合管理',
  '分析排除规则与 Only Fail 双口径',
  'CP 重试坐标去重统一 die 口径',
  '晶圆图信息条与悬停首末 Fail',
  '批次良率 Excel 真实导出',
  'SFTP 目录下载路径围栏',
]
</script>

<template>
  <el-popover
    placement="bottom-end"
    :width="360"
    trigger="click"
    popper-class="release-notes-popover"
  >
    <template #reference>
      <el-button
        text
        circle
        class="icon-btn release-notes-trigger"
        data-testid="release-notes-trigger"
        :title="`v${APP_VERSION} 更新内容`"
        :aria-label="`查看 v${APP_VERSION} 更新内容`"
      >
        <el-icon :size="18" aria-hidden="true"><Bell /></el-icon>
      </el-button>
    </template>

    <section class="release-notes" aria-label="版本更新内容">
      <header class="release-notes__header">
        <div>
          <h3>v{{ APP_VERSION }} 更新速览</h3>
          <p>2026-11-28 发布</p>
        </div>
        <span class="release-notes__badge">当前版本</span>
      </header>
      <ul class="release-notes__list">
        <li v-for="item in updates" :key="item">
          <span class="release-notes__dot" aria-hidden="true"></span>
          <span>{{ item }}</span>
        </li>
      </ul>
      <a
        class="release-notes__link"
        :href="detailsUrl"
        target="_blank"
        rel="noopener"
      >
        查看完整版本历程
        <el-icon :size="14" aria-hidden="true"><ArrowRight /></el-icon>
      </a>
    </section>
  </el-popover>
</template>

<style scoped>
.release-notes-trigger {
  color: var(--text-2);
  transition: color 0.2s ease, background-color 0.2s ease;
}

.release-notes-trigger:hover {
  color: var(--brand);
  background-color: var(--bg-3);
}

.release-notes-trigger:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
  border-radius: 4px;
}

.release-notes {
  display: flex;
  flex-direction: column;
  gap: 14px;
  color: var(--text);
}

.release-notes__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.release-notes__header h3 {
  margin: 0;
  font-size: var(--p-fs-lead);
  font-weight: 700;
  line-height: 1.3;
}

.release-notes__header p {
  margin: 4px 0 0;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}

.release-notes__badge {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: var(--p-fs-micro);
  color: var(--brand);
  background: color-mix(in srgb, var(--brand) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--brand) 28%, transparent);
}

.release-notes__list {
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.release-notes__list li {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  font-size: var(--p-fs-small);
  line-height: 1.45;
}

.release-notes__dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  margin-top: 7px;
  border-radius: 50%;
  background: var(--brand);
}

.release-notes__link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  font-size: var(--p-fs-small);
  font-weight: 600;
  color: var(--brand);
  text-decoration: none;
}

.release-notes__link:hover {
  text-decoration: underline;
}

.release-notes__link:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 3px;
  border-radius: 2px;
}
</style>

<style>
.release-notes-popover.el-popover.el-popper {
  padding: 16px;
  color: var(--text);
  background: var(--bg-2);
  border: 1px solid var(--border-2);
  box-shadow: var(--shadow-lg);
}
</style>
