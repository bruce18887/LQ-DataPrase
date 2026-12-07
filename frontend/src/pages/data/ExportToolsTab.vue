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
          <!-- 快速选择：从 /summary/ 的 Total Fail 计数里挑前 X 个并回填参数选择器
               （判据是纯函数 `composables/exportFailTop.ts`，e2e 只证明这条接线）。
               它做的是**帮用户选参数**，不提交作业；导出仍走下方「批量导出 Excel / PPT」。 -->
          <div class="quick-fail-row" data-testid="quick-fail-row">
            <div class="quick-fail-controls">
              <span class="quick-fail-label">快速选择 · 前</span>
              <el-input-number
                :model-value="failTopN"
                size="small"
                :min="1"
                :max="100"
                :step="1"
                aria-label="快速选择测试项数"
                data-testid="quick-fail-n"
                class="quick-fail-n"
                @update:model-value="onFailTopNChange"
              />
              <span class="quick-fail-label">个 Total Fail 测试项 ·</span>
              <el-button
                size="small"
                :loading="quickFailLoading"
                :disabled="params.length === 0"
                data-testid="quick-fail-select"
                @click="onQuickFailSelect"
              >
                <el-icon aria-hidden="true"><Select /></el-icon> 快速选择
              </el-button>
            </div>
            <div class="quick-fail-hint">按 Total Fail 降序选取并回填上方选择器；导出顺序仍按测试数据列序</div>
          </div>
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
import { Histogram, Select } from '@element-plus/icons-vue'
import api from '../../api'
import { analysisApi } from '../../api/analysis'
import { useExport } from '../analysis/composables/useExport'
import { jobFailureView } from '../../composables/jobPolling'
import { useSingleTabStore } from '../../stores/analysisTabs'
import ExportEmptyState from './components/export/ExportEmptyState.vue'
import ExportParamSelector from './components/export/ExportParamSelector.vue'
import ExportGroupingCard from './components/export/ExportGroupingCard.vue'
import ExportChartConfig from './components/export/ExportChartConfig.vue'
import ExportActions from './components/export/ExportActions.vue'
import { safeGetItem, safeSetItem } from '../../utils/safeStorage'
import { pickTopFailParams, type FailOverviewRow } from './composables/exportFailTop'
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
/** 快速选择的 X（1–100，默认 10）。只用于选取，不进请求体（导出作业不知道「前几名」）。 */
const failTopN = ref(10)
const quickFailLoading = ref(false)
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
  // 一进入就清空两份：`params` 是「当前文件列」的唯一来源，留着旧文件的列会让
  // 快速选择按钮（判据 `params.length === 0`）在新列就绪的窗口里仍可点，
  // 拿上一个文件的列序去选，误报「没有 Total Fail」或静默少选。
  localParams.value = []
  params.value = []
  if (!fileId) return
  try {
    const { data } = await api.post('/analysis/histogram/', { file_id: fileId, params: [] })
    // 过期响应不得覆盖新文件的列：fileId 是本次闭包的快照，期间又切了文件就丢弃。
    if (props.fileId !== fileId) return
    params.value = Object.keys(data.results || {})
  } catch {
    // 失败分支同样要先判快照，避免旧请求的清空动作落到新文件头上。
    if (props.fileId !== fileId) return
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

// el-input-number 清空输入时发射 undefined，保持原值；越界钳到 1–100（与 :min/:max 同口径）。
// 不钳的话「前 0 个」「前 100000 个」会被原样交给选取函数 —— 前者静默什么都不导，后者等于全选。
function onFailTopNChange(value: number | undefined) {
  if (value == null) return
  failTopN.value = Math.min(100, Math.max(1, Math.floor(value)))
}

async function onQuickFailSelect() {
  if (!props.fileId || quickFailLoading.value) return
  // 发起时就把「这一次请求属于哪个文件」和「那一刻的参数列序」锁定下来：
  // 本组件在 DataManagement 里跨 fileId 常驻，await 期间用户可能切文件，
  // 而 watch(fileId) 会把 params 清空或换成新文件的那一套。
  const fid = props.fileId
  const avail = params.value.slice()
  quickFailLoading.value = true
  try {
    // /summary/ 有进程内缓存，这一发就是仪表板那一次的口径（total_fail_count 来自同一算法）。
    const { data } = await analysisApi.getDashboard(fid)
    // 在飞期间切了文件：这一发属于旧文件，直接丢弃 —— 不提示、不写选择器（loading 仍由 finally 复位）。
    // 少了这道闸会有两种坏：新文件参数尚未回填时误报「无 fail 项」，或用 A 的排名与列序写进 B 的选择器。
    if (props.fileId !== fid) return
    const rows = (data?.test_item_overview ?? []) as FailOverviewRow[]
    const picked = pickTopFailParams(rows, failTopN.value, avail)
    if (!picked.length) {
      ElMessage.warning('当前文件没有 Total Fail 测试项可选')
      return
    }
    // 只回填参数选择器（用户可核对/增删）；导出仍由下方「批量导出 Excel / PPT」触发，
    // 图表开关 / Sigma / 分组配置沿用当前界面状态，作业按测试数据列序出图。
    localParams.value = picked
    ElMessage.success(`已选择 ${picked.length} 个 Total Fail 测试项`)
  } catch (error) {
    // 取数失败的提示交回 axios 拦截器（单声源）—— 页面再补一句就是两条同义 toast（lessons 2026-10-23）；
    // console 留痕供排障，不弹第二条。
    console.error('[quick-select] 获取 Total Fail 摘要失败', error)
  } finally {
    quickFailLoading.value = false
  }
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

.quick-fail-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px dashed var(--border);
  border-radius: 10px;
  background: var(--bg-2);
}

.quick-fail-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  /* 窄窗口兜底：整行换行，而不是把数值框挤没（同族实测见 lessons 2026-10-23） */
  flex-wrap: wrap;
}

.quick-fail-label {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  white-space: nowrap;
}

/* 宽度锁死：el-input-number 默认 flex: 0 1 auto，会被同行的说明文案压到输入区 0px */
.quick-fail-n {
  width: 96px;
  flex: 0 0 auto;
}

.quick-fail-hint {
  font-size: var(--p-fs-micro);
  color: var(--text-3);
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
