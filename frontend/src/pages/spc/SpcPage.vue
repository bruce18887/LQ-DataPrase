<template>
  <div class="spc-page" data-testid="spc-page">
    <el-alert
      class="spc-dev-notice"
      data-testid="spc-dev-notice"
      type="warning"
      :closable="false"
      show-icon
      title="SPC 分析开发中"
    >
      界面与指标口径仍在调整，结果仅供参考，请勿用于正式放行判定。
    </el-alert>

    <el-alert
      v-if="filesError"
      data-testid="spc-files-error"
      type="error"
      :closable="false"
      show-icon
      :title="filesError"
    >
      <el-button data-testid="spc-files-retry" size="small" @click="loadFiles"><el-icon><RefreshRight /></el-icon><span>重试</span></el-button>
    </el-alert>

    <el-empty v-else-if="files.length === 0" description="请先在数据管理页面上传数据文件" />
    <SpcTab v-else :files="files" />
  </div>
</template>

<script setup lang="ts">
import { onActivated, ref } from 'vue'
// 文件列表加载失败的重试（RefreshRight：重试族，与刷新/重置分开）
import { RefreshRight } from '@element-plus/icons-vue'
import { datafilesApi } from '../../api/datafiles'
import { formatError } from '../../utils/error'
import SpcTab from '../analysis/components/spc/SpcTab.vue'

const files = ref<any[]>([])
const filesError = ref('')

onActivated(loadFiles)

async function loadFiles() {
  try {
    const { data } = await datafilesApi.getOptions({ include_error: 1 })
    files.value = Array.isArray(data) ? data : data.results || []
    filesError.value = ''
  } catch (e) {
    filesError.value = formatError(e, '文件列表加载失败，请重试')
  }
}
</script>

<style scoped>
.spc-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding-bottom: 24px;
}

.spc-page :deep(.el-alert__description) {
  margin-top: 2px;
}
</style>
