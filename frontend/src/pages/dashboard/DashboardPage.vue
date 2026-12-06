<template>
  <div class="dashboard-page">
    <el-tabs v-model="activeTab" class="dash-tabs">
      <!-- 页签图标走 `<template #label>`：`label` 是字符串属性，装不下组件（实测补充第 1 行）。
           图标位 aria-hidden ⇒ 可访问名只剩正文，与 SettingsPage / Sidebar 同范式；
           6px 间距来自 styles/utilities.css 的全站唯一出口，不在本页再抄一份。 -->
      <el-tab-pane name="single">
        <template #label><el-icon aria-hidden="true"><DataAnalysis /></el-icon>单文件分析</template>
    <!-- 文件选择行（同批次页头结构） -->
    <header class="single-head">
      <!-- popper-class 是 e2e 的实例级下拉身份串（与 helpers/elplus.ts 的 DASH_FILE_POPPER 同值），改一处必须同步另一处 -->
      <FileSelect
        v-model="selectedFileId"
        :files="files"
        placeholder="请选择数据文件"
        show-meta
        @change="onFileChange"
        :loading="filesLoading"
        clearable
        popper-class="dp-dash-file-popper"
        class="dash-file-select"
      />
      <span class="dash-meta">更新: {{ updateTime }}</span>
    </header>
    <!-- 空态 / 加载态 / 错误态 -->
    <el-empty v-if="!filesLoading && files.length === 0" description="暂无数据文件，请先在数据管理页面上传 ATE 数据文件" />
    <div v-else-if="filesLoading && !data" v-loading="true" element-loading-text="加载文件列表..." style="min-height:200px" />
    <div v-else-if="loading && !data" v-loading="loading" element-loading-text="加载仪表板数据..." style="min-height:200px" />
    <el-empty v-else-if="error && !data" description="未选择数据文件或该文件暂无数据" />

    <!-- 部分错误提示 -->
    <el-alert v-if="error && data" type="warning" title="部分数据加载失败，已显示缓存内容" :closable="false" show-icon style="margin-bottom: 16px" />

    <!-- ==================== 数据态 ==================== -->
    <!-- 加载态**覆盖**在数据区之上，而不是另起一条兄弟占位（本行之前是兄弟占位的形状）：
         切文件时 `data` 还挂着上一个文件的结果，兄弟占位等于「一个转圈的空条 + 下面整屏旧数字」，
         而且旧行仍可点 ⇒ `goToAnalysis` 会拿新 fileId 配旧参数名。遮罩顺带挡住指针。 -->
    <div v-if="data" v-loading="loading" element-loading-text="正在加载所选文件的数据..." class="dash-data">
      <!-- 总览条（信息记录中枢，取代 KPI 大卡） -->
      <OverviewStrip
        :metrics="metrics"
        :uph="uphData"
        :program="data?.program_name || ''"
        :test-start="testStartTime"
        :dedupe="data?.dedupe ?? null"
      />

      <!-- 质量警报（单横幅，可展开明细） -->
      <AlertBanner :alerts="qualityAlerts" />

      <!-- 图表双列：Bin 构成 Pareto + Site 良率柱线组合 -->
      <div class="dash-charts">
        <div class="sec-card">
          <div class="sec-head"><h3><el-icon aria-hidden="true"><List /></el-icon> Bin 构成</h3><span class="sec-desc">Pareto 降序 · 色即语义</span></div>
          <div class="sec-body">
            <BinDistribution :bin-pie-data="data?.bin_pie_data || []" />
          </div>
        </div>
        <SiteYieldAnalysis
          :site-yield-data="data?.site_yield_data || []"
          :overall-yield="metrics.yield_pct || 0"
        />
      </div>

      <!-- Bin x Site 交叉表（表格 / 热力图页签） -->
      <BinSiteCrossTable
        :bin-table-data="binTableData"
        :bin-site-columns="binSiteColumns"
      />

      <!-- 测试项总览（13 列表格 + CPK 比例条 + Top 10 Only Fail chip） -->
      <TestItemOverviewSection
        :items="testItemOverview"
        :file-id="data?.file_id || null"
        :param-total="data?.param_total"
        :top-n="data?.top_n"
      />

      <!-- UPH 效率明细（紧凑信息带，页面最底部） -->
      <UphCard :uph-data="uphData" :uph-loading="uphLoading" :uph-error="uphError" />

      <!-- 导出 -->
      <ExportFooter
        :file-id="data?.file_id || null"
        :update-time="updateTime"
      />
    </div>
      </el-tab-pane>

      <el-tab-pane name="batch">
        <template #label><el-icon aria-hidden="true"><Box /></el-icon>批次良率</template>
        <BatchYieldTab />
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, onActivated, watch } from 'vue'
// 页签与卡头图标（映射总表：📊 分析 → DataAnalysis、📦 批次 → Box、📋 清单 → List）
import { Box, DataAnalysis, List } from '@element-plus/icons-vue'
import { useFilesStore } from '../../stores/files'
import api from '../../api'
import { datafilesApi } from '../../api/datafiles'
import { analysisApi } from '../../api/analysis'
import UphCard from './components/UphCard.vue'
import BatchYieldTab from './components/BatchYieldTab.vue'
import OverviewStrip from './components/OverviewStrip.vue'
import AlertBanner from './components/AlertBanner.vue'
import BinDistribution from './components/BinDistribution.vue'
import SiteYieldAnalysis from './components/SiteYieldAnalysis.vue'
import BinSiteCrossTable from './components/BinSiteCrossTable.vue'
import TestItemOverviewSection from './components/TestItemOverviewSection.vue'
import type { DedupeInfo, TestItemOverview, UphData } from '../../types'
import ExportFooter from './components/ExportFooter.vue'
import FileSelect from '../../components/common/FileSelect.vue'

const filesStore = useFilesStore()

interface DashboardData {
  file_id: number
  filename: string
  program_name: string
  metrics: { total_rows: number; pass_count: number; fail_count: number; yield_pct: number; format: string }
  /** 坐标去重读数在 payload 顶层（不是 metrics.dedupe）；旧后端/非 CP 文件缺省 */
  dedupe?: DedupeInfo
  bin_pie_data: { name: string; value: number }[]
  site_yield_data: { Site: string; Yield: string; Total: number; PassCount: number }[]
  fail_test_items: { name: string; fail_count: number; percentage: number }[]
  quality_overview: {
    numeric_items: number
    items_with_limits: number
    site_count: number
    bin_types: number
    fail_bin_count: number
  }
  bin_table_data?: any[]
  bin_site_columns?: string[]
  param_stats?: any[]
  /** 后端封顶前的参数数与本次生效上限；2026-11-27 起缺省 = 不封顶（top_n=null） */
  param_total?: number
  top_n?: number | null
  test_item_overview?: TestItemOverview[]
  quality_alerts?: any[]
}

const files = ref<any[]>([])
const filesLoading = ref(true)
const selectedFileId = ref<number | null>(null)
const loading = ref(false)
const error = ref(false)
const activeTab = ref('single')
// 下面这份 /summary/ 响应是全页最重的对象（phases[].bin_info[] / site_total / uph 整包），
// 且只会整体替换、从不就地改字段（TestItemOverviewSection:165 排序前也先 [...] 拷贝）
// ⇒ 一律 shallowRef：只有引用变化进依赖表，代理层不再给每个内层对象建 Proxy。
const data = shallowRef<DashboardData | null>(null)
const metrics = ref({ total_rows: 0, pass_count: 0, fail_count: 0, yield_pct: 0, format: 'N/A' })
const binTableData = shallowRef<any[]>([])
const binSiteColumns = shallowRef<string[]>([])
const updateTime = ref('')
const testItemOverview = shallowRef<TestItemOverview[]>([])
const qualityAlerts = shallowRef<any[]>([])
// 页面级 UPH 拉取：总览条与 UPH 明细共用同一份数据（避免重复请求）
const uphData = ref<UphData | null>(null)
// 拉取态一并由页面持有：UphCard 原先在 uphData 还没落地时自己再发一次同样的请求
// （:215 先写 data ⇒ 它的 fileId 立刻变化，而此刻 uphData 仍为 null ⇒ 条件成立），
// 于是一次切文件打两份 UPH。现在卡片只消费页面这一份。
const uphLoading = ref(false)
const uphError = ref(false)
// 测试开始：文件元数据 metadata.start_time（列表接口不带 metadata，走详情接口，去时区后缀保留到分钟）
const testStartTime = ref('')

async function loadUph(fileId: number) {
  uphLoading.value = true
  uphError.value = false
  try {
    const resp = await analysisApi.getUph(fileId)
    uphData.value = resp.data as UphData
  } catch {
    uphData.value = null
    uphError.value = true
  } finally {
    uphLoading.value = false
  }
}

async function loadFileMeta(fileId: number) {
  try {
    const { data } = await api.get(`/files/${fileId}/`)
    const st = data?.metadata?.start_time
    testStartTime.value = typeof st === 'string' ? st.replace(/\s+UTC[+-]\d+.*$/, '').slice(0, 16) : ''
  } catch {
    testStartTime.value = ''
  }
}

async function loadFiles() {
  filesLoading.value = true
  try {
    // 下拉只需要标量列：走轻量 options 端点（不算 stage/data_date、不 join owner）。
    // include_error 保持旧下拉的可见范围（此前未按 status 过滤）。
    const { data } = await datafilesApi.getOptions({ include_error: 1 })
    files.value = Array.isArray(data) ? data : data.results || []
  } catch {
    files.value = []
  } finally {
    filesLoading.value = false
  }
}

// 请求序号守卫：快速切换文件时旧请求晚到会覆盖新数据（竞态）。
// onFileChange 直接 await analysisApi.getDashboard() 而未走 useAsyncData，
// 故须手动加序号守卫——过期响应不写入 ref。
let _dashSeq = 0

async function onFileChange() {
  if (!selectedFileId.value) {
    data.value = null
    error.value = false
    uphData.value = null
    uphLoading.value = false
    uphError.value = false
    return
  }
  const mySeq = ++_dashSeq
  loading.value = true
  error.value = false
  try {
    const res = await analysisApi.getDashboard(selectedFileId.value)
    if (mySeq !== _dashSeq) return // 过期响应，丢弃
    const d = res.data as DashboardData
    // 后端错误形态统一为 {code, message, detail}（评审 P1-5）；/summary/ 这三条
    // 是「带 HTTP 200 的部分失败」（渲染能拿到的数据 + 标错误态），刻意不改状态码
    if (res.data.code) {
      // Partial error: render whatever data came along
      data.value = d
      // 兜底：/summary/ 缺 metrics 时保持默认值，避免模板 metrics.yield_pct 抛 TypeError
      // （fresh-seed e2e 既有崩溃，2026-08-29 todo Review 已建议修复）
      metrics.value = d.metrics || metrics.value
      binTableData.value = d.bin_table_data || []
      binSiteColumns.value = d.bin_site_columns || []
      testItemOverview.value = d.test_item_overview || []
      qualityAlerts.value = d.quality_alerts || []
      error.value = true
      return
    }
    data.value = d
    metrics.value = d.metrics || metrics.value
    binTableData.value = d.bin_table_data || []
    binSiteColumns.value = d.bin_site_columns || []
    testItemOverview.value = d.test_item_overview || []
    qualityAlerts.value = d.quality_alerts || []
    loadUph(selectedFileId.value)
    loadFileMeta(selectedFileId.value)
  } catch {
    if (mySeq !== _dashSeq) return // 过期请求的错误同样丢弃
    error.value = true
  } finally {
    if (mySeq === _dashSeq) loading.value = false
  }
}

// Reconcile the file selection after the list (re)loads. Without this, after
// deleting the viewed file the dashboard kept rendering stale `data` (old
// filename/program) and a frozen update time, because the watcher only
// reloaded the file list. Now we drop stale data and re-pick the latest file.
async function reconcileSelection() {
  updateTime.value = new Date().toLocaleTimeString('zh-CN')
  if (files.value.length === 0) {
    selectedFileId.value = null
    data.value = null
    error.value = false
    loading.value = false
    return
  }
  if (!selectedFileId.value || !files.value.some((f) => f.id === selectedFileId.value)) {
    selectedFileId.value = files.value[0].id
    await onFileChange()
  }
}

// SFTP 导入 / 删除等外部操作后刷新文件列表并复核选择
watch(() => filesStore.filesVersion, async () => {
  await loadFiles()
  await reconcileSelection()
})
// 「进入即拉」只挂 onActivated（同 `DataManagement.vue` 的口径）：被
// `MainLayout.vue:12` 的 `<keep-alive :max="10">` 缓存后，首次进入 mounted 与 activated
// **都**触发，而旧 onMounted 与这里的 activated 干的是**同一件事**（loadFiles +
// reconcileSelection）⇒ 一次导航两条 `/files/options/`（服务端 access log 实测：改前
// 每次进入 2 发、改后 1 发）。刻意不再 onMounted。
onActivated(async () => {
  await loadFiles()
  await reconcileSelection()
})
</script>

<style scoped>
/* ================================================================
   LQ-DataPrase Dashboard — 页面篇（指南 §11.2，定稿 2026-08-30）
   ================================================================ */

/* ----- Root & Containers ----- */
.dashboard-page {
  padding: 20px 24px 28px;
  background: var(--bg);
  min-height: 100%;
}

/* 遮罩盖的是整块数据区（可达两三千 px 高），EP 默认把 spinner 放在容器 50% 处 ⇒ 用户视口里
   根本看不到它。钉进首屏，「正在加载所选文件」这件事才真的可见（遮罩本身只有变暗）。 */
.dash-data :deep(.el-loading-spinner) {
  top: 120px;
  margin-top: 0;
}

/* ----- Tabs ----- */
.dash-tabs {
  margin-top: 8px;
}

.dash-tabs :deep(.el-tabs__header) {
  margin-bottom: 16px;
}

.dash-tabs :deep(.el-tabs__item) {
  font-size: var(--p-fs-base);
  font-weight: 600;
}

.dash-tabs :deep(.el-tabs__content) {
  padding: 0;
}

/* 单文件 Tab 页头行（同批次页头：选择器 + 更新元信息） */
.single-head {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 2px 0 14px;
}
.dash-file-select { width: 320px; max-width: 100%; }
.dash-meta {
  margin-left: auto;
  font-size: var(--p-fs-dense);
  color: var(--text-3);
  white-space: nowrap;
}

/* ================================================================
   图表双列（Bin Pareto + Site 柱线组合，<900px 堆叠）
   ================================================================ */
.dash-charts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin-bottom: 14px;
}
@media (max-width: 900px) {
  .dash-charts { grid-template-columns: 1fr; }
}

/* Section 卡（§10.4 定稿：浅底带卡头） */
.sec-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.sec-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
  flex-shrink: 0;
}
.sec-head h3 {
  margin: 0;
  font-size: var(--p-fs-small);
  font-weight: 700;
  color: var(--text);
}
.sec-desc {
  font-size: var(--p-fs-micro);
  color: var(--text-3);
}
.sec-body {
  flex: 1;
  min-height: 0;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
</style>
