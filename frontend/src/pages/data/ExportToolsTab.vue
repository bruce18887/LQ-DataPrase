<template>
  <div class="export-tools">
    <div class="export-card">
      <div class="card-header">
        <div class="card-title-group">
          <span class="card-icon" aria-hidden="true"><el-icon><Histogram /></el-icon></span>
          <span class="card-title">批量导出参数分布图</span>
        </div>
        <span v-if="currentFileName" class="current-file">当前文件：{{ currentFileName }}</span>
      </div>

      <div class="card-body">
        <ExportEmptyState v-if="!fileId" />

        <template v-else>
          <ExportParamSelector v-model="localParams" :params="params" />
          <ExportGroupingCard v-model="grouping" :params="localParams" />
          <ExportChartConfig
            v-model:chart-config="chartConfig"
            v-model:bar-width-percent="barWidthPercent"
            v-model:ignore-no-limit="ignoreNoLimit"
          />
          <ExportActions
            v-model:sigma="localSigma"
            :exporting="exporting"
            :batch-active="batchActive"
            :batch-progress="batchProgress"
            :batch-queue-position="batchQueuePosition"
            :has-params="localParams.length > 0"
            @export-sigma="onExportSigma"
            @export-batch="onExportBatch"
          />
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { ElMessage } from 'element-plus'
import { Histogram } from '@element-plus/icons-vue'
import api from '../../api'
import { useExport } from '../analysis/composables/useExport'
import { jobFailureView } from '../../composables/jobPolling'
import { useSingleTabStore } from '../../stores/analysisTabs'
import ExportEmptyState from './components/export/ExportEmptyState.vue'
import ExportParamSelector from './components/export/ExportParamSelector.vue'
import ExportGroupingCard from './components/export/ExportGroupingCard.vue'
import ExportChartConfig from './components/export/ExportChartConfig.vue'
import ExportActions from './components/export/ExportActions.vue'
import { safeGetItem, safeSetItem } from '../../utils/safeStorage'
import {
  groupingExportBlocked, groupingValidationError, hasGroupingRules, parseGroupingConfig, resolveGroups,
  type GroupingConfig,
} from './composables/exportGrouping'

const props = defineProps<{
  files: any[]
  fileId?: number | null
}>()

// 导出面板沿用「单文件分析」那一份图表显示与筛选口径（同一子 store），
// 不会因分析页的 tab 拆分而读到空字段
const singleTab = useSingleTabStore()

const params = ref<string[]>([])
const localParams = ref<string[]>([])
const localSigma = ref(3)
const chartConfig = ref<string[]>(singleTab.chartConfig)
const barWidthPercent = ref(singleTab.barWidthPercent)
const ignoreNoLimit = ref(singleTab.ignoreNoLimit)

// 归类规则只存 localStorage（spec §9：不做服务端保存/跨设备同步），且按文件分键 ——
// 每个文件的参数集合不同，规则混用只会让另一个文件满屏「其他」。
const GROUPING_KEY = (fileId: number | null) => `lqdp.export.grouping.${fileId ?? 'none'}`

const grouping = ref<GroupingConfig>(parseGroupingConfig(
  props.fileId ? safeGetItem(GROUPING_KEY(props.fileId)) : null))

watch(() => props.fileId, (fileId) => {
  grouping.value = parseGroupingConfig(fileId ? safeGetItem(GROUPING_KEY(fileId)) : null)
}, { immediate: false })

watch(grouping, (value) => {
  if (props.fileId) safeSetItem(GROUPING_KEY(props.fileId), JSON.stringify(value))
}, { deep: true })

const currentFileName = computed(() => {
  const f = props.files.find((item) => item.id === props.fileId)
  return f?.filename ?? ''
})

const { exporting, batchActive, batchProgress, batchQueuePosition, exportSigmaLimit, exportBatchCharts } = useExport(() => props.fileId ?? null)

// Load params when file changes
watch(() => props.fileId, async (fileId) => {
  localParams.value = []
  if (!fileId) { params.value = []; return }
  try {
    const { data } = await api.post('/analysis/histogram/', { file_id: fileId, params: [] })
    params.value = Object.keys(data.results || {})
  } catch {
    params.value = []
  }
}, { immediate: true })

// Persist UI config to store
watch(chartConfig, (val) => { singleTab.chartConfig = val }, { deep: true })
watch(barWidthPercent, (val) => { singleTab.barWidthPercent = val })
watch(ignoreNoLimit, (val) => { singleTab.ignoreNoLimit = val })

function onExportSigma() {
  // silent + 页面提示：保留超时/失败的定制文案，避免与拦截器全局提示重复
  exportSigmaLimit(localSigma.value, { onlyValidLimits: ignoreNoLimit.value }, { silent: true }).catch(() => {
    ElMessage.error('Sigma Limit 导出失败，请稍后重试')
  })
}

function onExportBatch(format: string) {
  // PPT 带分组必 400（后端 `groups_not_supported`），而作业提交是 arraybuffer 请求，
  // 读不到响应里的错误码 —— 用户只会看到一句英文的 400。这里先显式拦下（R15）。
  const blocked = groupingExportBlocked(format, grouping.value)
  if (blocked) {
    ElMessage.warning(blocked)
    return
  }
  // 提交前自校验（R13）：分类名空/重名/占用「其他」都在这里拦下 —— 后端只做结构校验，
  // 这类「用户少打了一个字」的错误不该走一趟作业再拿 400。只在「确有有效规则」时校验：
  // 全是空壳分类时请求不带分组、走旧版式，拦下来只会挡住正常的编辑中间态。
  const groupingError = groupingValidationError(grouping.value)
  if (groupingError) {
    ElMessage.error(groupingError)
    return
  }
  // 显式标成可扩展对象：分组是可选字段，只在「有有效规则」时出现，
  // 无分组时请求体与旧版逐字相同（后端据此走「每项一 sheet」的老路径）。
  const options: Record<string, any> = {
    show_limit: chartConfig.value.includes('limit'),
    show_3sigma: chartConfig.value.includes('s3'),
    show_4sigma: chartConfig.value.includes('s4'),
    show_6sigma: chartConfig.value.includes('s6'),
    show_normal: chartConfig.value.includes('normal'),
    show_kde: chartConfig.value.includes('kde'),
  }
  if (hasGroupingRules(grouping.value)) {
    options.groups = resolveGroups(localParams.value, grouping.value.groups, grouping.value.strategy)
    options.max_items_per_sheet = grouping.value.maxItemsPerSheet
  }
  // 走作业后 Promise 不会 reject（失败以 reason 返回），旧的 `.catch()` + 「导出超时」
  // 分支就成了死代码。文案统一由 `jobFailureView` 决定：gave-up 是 info，不是红条。
  exportBatchCharts(localParams.value, format, options, { silent: true }).then((res) => {
    if (res.ok) {
      ElMessage.success('下载完成')
      return
    }
    const view = jobFailureView(res.reason ?? 'job-failed', res.message)
    ElMessage[view.level](view.text)
  })
}
</script>

<style scoped>
.export-tools {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.export-card {
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px;
  background: var(--bg-2);
  border-bottom: 1px solid var(--border);
}

.card-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.card-icon { font-size: var(--p-fs-lead); }

.card-title {
  font-size: var(--p-fs-base);
  font-weight: 600;
  color: var(--text);
}

.current-file {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 320px;
}

.card-body {
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* Night theme overrides */
:root[data-theme="night"] .export-card {
  background: rgba(255, 255, 255, 0.03);
  border-color: rgba(255, 255, 255, 0.08);
}

:root[data-theme="night"] .card-header {
  background: rgba(255, 255, 255, 0.04);
  border-color: rgba(255, 255, 255, 0.06);
}
</style>
