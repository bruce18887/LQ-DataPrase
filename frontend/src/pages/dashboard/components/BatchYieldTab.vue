<template>
  <div class="batch-yield-tab">
    <!-- 页头一行（指南 §11.3）：标题 + 批次下拉 + 元信息 + 加载/导出按钮 -->
    <header class="batch-head">
      <h1 class="batch-title"><el-icon aria-hidden="true"><Box /></el-icon> 批次良率</h1>
      <div class="batch-selector">
        <el-select
          :model-value="selectedBatch"
          placeholder="选择批次"
          clearable
          @update:model-value="onBatchSelect"
          style="width: 300px"
        >
          <el-option
            v-for="b in batches"
            :key="b.batch_name"
            :label="`${b.batch_name} (${b.count}文件)`"
            :value="b.batch_name"
          />
        </el-select>
      </div>
      <span class="batch-meta">{{ fileCountText }} · 更新: {{ updateTime }}</span>
      <!-- 工具条 CTA 范式（Global Constraint 4）：图标 + 留文字。文案必须进 <span>
           才吃得到 EP 自带的 `.el-button [class*=el-icon]+span{margin-left:6px}`——
           .el-button 是 inline-flex，模板里的裸空格会被折成匿名项而消失。 -->
      <el-button :loading="loading" :disabled="!selectedBatch" @click="loadBatchData">
        <el-icon aria-hidden="true"><Search /></el-icon><span>加载批次报表</span>
      </el-button>
      <el-button v-if="batchData" type="primary" :loading="exporting" @click="exportExcel">
        <el-icon aria-hidden="true"><Document /></el-icon><span>导出 Excel</span>
      </el-button>
      <el-button v-if="batchData" :loading="exporting" @click="exportHtmlReport(selectedBatch)">
        <el-icon aria-hidden="true"><Download /></el-icon><span>导出 HTML</span>
      </el-button>
    </header>

    <template v-if="batchData">
      <!-- 1. 阶段胶囊过滤条：点击即全局过滤（激活 = 品牌渐变实底） -->
      <StageFilterBar
        :stages="batchData.stage_yields || []"
        :model-value="stageFilter"
        @update:modelValue="onStageFilter"
      />

      <!-- 2. QA 数量校验：四色横幅（可展开明细），仅全部/FT 阶段可见 -->
      <QaValidationBar :checks="visibleQaChecks" />

      <!-- 3. 阶段汇总卡：总览条 + 树形表 + 良率趋势同卡合并 -->
      <el-card v-if="filteredStages.length" shadow="never" class="section-card">
        <template #header><el-icon aria-hidden="true"><List /></el-icon> 阶段汇总 <span class="card-desc">总览条 + 树形表 + 良率趋势</span></template>
        <PhaseSummaryTree
          :stages="filteredStages"
          :phases="filteredSummary"
          :kpi="summaryKpi"
          :stage-filtered="!!stageFilter"
        />
        <div v-if="filteredPhases.length" class="trend-divider">
          <el-icon aria-hidden="true"><TrendCharts /></el-icon> 良率趋势
        </div>
        <YieldTrendChart v-if="filteredPhases.length" ref="yieldTrendChartRef" :phases="filteredPhases" />
      </el-card>

      <!-- 5. Phase Detail Table（默认展开，可手动收起；max-height 提升以多显示行） -->
      <!-- 图标走 Task 1 新开的 `#title` 出口；`title` prop 摘掉 emoji 后仍是这颗按钮的
           可访问名（`${title} 收起/展开`），读屏与按名断言因此拿到的都是干净文案。 -->
      <CollapsibleSection title="阶段明细表" default-open>
        <template #title><el-icon aria-hidden="true"><Histogram /></el-icon> 阶段明细表</template>
        <el-table :data="filteredPhases" size="small" max-height="560" class="detail-table" :row-key="(row: any) => row.filename">
          <el-table-column type="expand">
            <template #default="{ row }">
              <div class="phase-detail-expand">
                <div class="detail-row">
                  <span class="detail-label">完整文件名</span>
                  <span class="detail-value mono">{{ row.filename }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">测试程序</span>
                  <span class="detail-value">{{ row.program_name || '---' }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">Lot ID</span>
                  <span class="detail-value">{{ row.lot_id || '---' }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">开始时间</span>
                  <span class="detail-value">{{ row.start_time || '---' }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">结束时间</span>
                  <span class="detail-value">{{ row.end_time || '---' }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">操作员</span>
                  <span class="detail-value">{{ row.operator || '---' }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">工站</span>
                  <span class="detail-value">{{ row.station || '---' }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">Device</span>
                  <span class="detail-value">{{ row.device_name || '---' }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">Tester</span>
                  <span class="detail-value">{{ row.tester_type || '---' }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">总测试时间</span>
                  <span class="detail-value">{{ row.total_test_time || '---' }}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">Handler</span>
                  <span class="detail-value">{{ row.handler || '---' }}</span>
                </div>
              </div>
            </template>
          </el-table-column>
          <el-table-column prop="phase" label="阶段" width="80" fixed show-overflow-tooltip />
          <el-table-column label="WAFER_ID" width="100" align="center">
            <template #default="{row}">{{ row.wafer_id || '-' }}</template>
          </el-table-column>
          <el-table-column prop="program_name" label="程序名称" min-width="140" />
          <el-table-column prop="lot_id" label="Lot ID" min-width="120" />
          <el-table-column prop="total" label="测试总数" width="90" align="right" />
          <el-table-column prop="pass_count" label="Pass" width="80" align="right" />
          <el-table-column prop="fail_count" label="Fail" width="70" align="right">
            <template #default="{row}">
              <span :style="{ color: row.fail_count > 0 ? 'var(--error)' : 'var(--success)', fontWeight: 'bold' }">
                {{ row.fail_count }}
              </span>
            </template>
          </el-table-column>
          <el-table-column prop="yield_pct" label="良率" width="80" align="center">
            <template #default="{row}">
              <YieldBadge :value="row.yield_pct" />
            </template>
          </el-table-column>
          <el-table-column prop="start_time" label="开始时间" min-width="160" />
          <el-table-column prop="end_time" label="结束时间" min-width="160" />
          <el-table-column prop="total_test_time" label="总测试时间" min-width="110" />
          <el-table-column prop="handler" label="Handler" min-width="100" />
        </el-table>
      </CollapsibleSection>

      <!-- 6. Site Yield Matrix（每 Site 合并单列：良率徽章 + Pass/Total 小字） -->
      <CollapsibleSection title="各 Site 良率矩阵" default-open>
        <template #title><el-icon aria-hidden="true"><Wafer /></el-icon> 各 Site 良率矩阵</template>
        <el-table :data="filteredSiteMatrix" size="small" max-height="350" class="matrix-table">
          <el-table-column prop="phase" label="阶段" min-width="80" fixed show-overflow-tooltip />
          <template v-for="site in batchData.sorted_sites" :key="site">
            <el-table-column :label="site" min-width="130" align="center">
              <template #default="{row}">
                <template v-if="row[`${site}_yield`] && row[`${site}_yield`] !== 'N/A'">
                  <YieldBadge :value="row[`${site}_yield`]" compact />
                  <span class="m-ratio">{{ row[`${site}_ratio`] }}</span>
                </template>
                <span v-else class="m-na">{{ row[`${site}_yield`] }}</span>
              </template>
            </el-table-column>
          </template>
          <el-table-column label="All Site" min-width="140" align="center" fixed="right">
            <template #default="{row}">
              <template v-if="row['all_yield'] && row['all_yield'] !== 'N/A'">
                <YieldBadge :value="row['all_yield']" compact />
                <span class="m-ratio">{{ row['all_ratio'] }}</span>
              </template>
              <span v-else class="m-na">{{ row['all_yield'] }}</span>
            </template>
          </el-table-column>
        </el-table>
      </CollapsibleSection>

      <!-- 7. Bin 分布（阶段下拉可选范围随阶段过滤收窄；卡内默认跨文件「全部合计」，也可切到所选单阶段） -->
      <BatchBinSection
        ref="binSectionRef"
        :phases="filteredPhases"
        :sorted-sites="batchData.sorted_sites || []"
        :scope="stageFilter"
        :phase-count="filteredPhases.length"
      />
    </template>

    <el-empty v-else-if="!loading" description="选择批次并加载数据" />
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, onMounted, onActivated, onBeforeUnmount, watch } from 'vue'
import { batchApi } from '../../../api/batch'
// 卡头/按钮图标（映射总表第 88 行 🔍📄📥 → Search/Document/Download；📦→Box、📋→List、📈→TrendCharts）
import {
  Box,
  Document,
  Download,
  Histogram,
  List,
  Search,
  TrendCharts,
} from '@element-plus/icons-vue'
// 自制领域图标：矩阵的列是晶圆上的 Site，`Position`（定位）只对上一半语义
import Wafer from '../../../components/icons/Wafer.vue'
import { useBatchExport } from '../composables/useBatchExport'
import { useFilesStore } from '../../../stores/files'
import StageFilterBar from './batch/StageFilterBar.vue'
import PhaseSummaryTree from './batch/PhaseSummaryTree.vue'
import YieldTrendChart from './batch/YieldTrendChart.vue'
import QaValidationBar from './batch/QaValidationBar.vue'
import BatchBinSection from './batch/BatchBinSection.vue'
import CollapsibleSection from '../../../components/common/CollapsibleSection.vue'
import YieldBadge from '../../../components/common/YieldBadge.vue'

const batches = ref<any[]>([])
const selectedBatch = ref('')
const loading = ref(false)
const batchData = shallowRef<any>(null)
const stageFilter = ref('')
const updateTime = ref('')

const { exporting, exportExcel, exportHtmlReport } = useBatchExport(() => batchData.value)

const fileCountText = computed(() =>
  batchData.value?.phases?.length ? `${batchData.value.phases.length} 个文件` : '-'
)

const filesStore = useFilesStore()

// Ref to child chart components
const yieldTrendChartRef = ref<InstanceType<typeof YieldTrendChart>>()
const binSectionRef = ref<InstanceType<typeof BatchBinSection>>()

// ── 阶段全局过滤：胶囊条点击 → 下方所有区块收窄到该 stage ──
const filteredStages = computed(() => {
  const stages = batchData.value?.stage_yields || []
  return stageFilter.value ? stages.filter((s: any) => s.stage === stageFilter.value) : stages
})

const filteredPhases = computed(() => {
  const phases = batchData.value?.phases || []
  return stageFilter.value ? phases.filter((p: any) => p.stage === stageFilter.value) : phases
})

const filteredSummary = computed(() => {
  const summary = batchData.value?.phase_summary || []
  return stageFilter.value ? summary.filter((s: any) => s.stage === stageFilter.value) : summary
})

const filteredSiteMatrix = computed(() => {
  const rows = batchData.value?.site_matrix || []
  return stageFilter.value ? rows.filter((r: any) => r.stage === stageFilter.value) : rows
})

// QA 校验属于 FT 阶段（QA ⊂ FT），过滤为全部或 FT 时可见
const visibleQaChecks = computed(() => {
  if (stageFilter.value && stageFilter.value !== 'FT') return []
  return batchData.value?.qa_checks || []
})

// 总览条：未过滤 → 批次整体 KPI；选中阶段 → 该阶段汇总值
const summaryKpi = computed(() => {
  const k = batchData.value?.kpi
  if (!k) return { input_total: 0, pass: 0, fail: 0, overall_yield: null }
  if (!stageFilter.value) {
    return {
      input_total: k.input_total ?? 0,
      pass: k.pass ?? 0,
      fail: k.fail ?? 0,
      overall_yield: k.overall_yield ?? null,
    }
  }
  const s = (batchData.value?.stage_yields || []).find((x: any) => x.stage === stageFilter.value)
  if (!s) return { input_total: 0, pass: 0, fail: 0, overall_yield: null }
  return {
    input_total: s.total,
    pass: s.pass_count,
    fail: s.fail_count,
    overall_yield: s.yield_pct,
  }
})

// ── Site / Bin×Site / UPH 已下沉为 Bin 分布卡内的「单阶段」口径 ──
//（由 BatchBinSection 从所选阶段现算，见 phaseSiteYieldRows/phaseBinSite/phaseUph）

function onStageFilter(v: string) {
  stageFilter.value = v
}

function onBatchSelect(val: string) {
  selectedBatch.value = val
  onBatchChange()
}

function onBatchChange() {
  batchData.value = null
  stageFilter.value = ''
}

async function loadBatches() {
  try {
    const { data } = await batchApi.listBatches()
    batches.value = data.batches || []
    // Reconcile: if the currently-selected batch was deleted, clear the view
    // so stale yield data doesn't linger after a delete/re-import.
    if (selectedBatch.value && !batches.value.some((b: any) => b.batch_name === selectedBatch.value)) {
      selectedBatch.value = ''
      onBatchChange()
    }
  } catch { /* ignore */ }
}

async function loadBatchData() {
  if (!selectedBatch.value) return
  loading.value = true
  try {
    const { data } = await batchApi.getBatchYieldData(selectedBatch.value)
    batchData.value = data
    updateTime.value = new Date().toLocaleTimeString('zh-CN')
  } catch {
    // 错误 toast 由 axios 拦截器统一弹出
  } finally {
    loading.value = false
  }
}

function handleResize() {
  yieldTrendChartRef.value?.handleResize()
  binSectionRef.value?.handleResize()
}

onMounted(() => {
  // 刻意**不**在这里调 `loadBatches()`：本组件位于 `DashboardPage` 之内，而
  // `MainLayout.vue:12` 用 `<keep-alive :max="10">` 包该页 ⇒ 首次进入 mounted 与 activated
  // **都**触发，两处各拉一遍就是「进一次仪表板发两条 `GET /batch-report/list_batches/`」
  //（`api/batch.ts` 裸 `api.get`，无缓存无单飞）。2026-10-22 生产日志每段导航都是 ×2
  //（06:15:19 / 06:44:01 / 06:45:27 / 06:46:04）。进入即拉统一收进下面的 onActivated。
  // resize 监听是正当的 mounted-only 副作用（与取数无关），留在这一处。
  window.addEventListener('resize', handleResize)
})

// keep-alive 页面激活 / 文件变更（SFTP 下载、导入、删除）后刷新批次列表，
// 否则新下载的批次不会出现在选择器里（DashboardPage 被 keep-alive 缓存）。
// 这条是本页唯一的「进入即拉」入口（Task 5 口径，同 `DashboardPage.vue` 的 onActivated）。
onActivated(() => {
  loadBatches()
})
watch(() => filesStore.filesVersion, () => {
  loadBatches()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
})

defineExpose({ handleResize })
</script>

<style scoped>
.batch-yield-tab {
  padding: 0;
}

/* —— 页头一行 —— */
.batch-head {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 2px 0 14px;
}
.batch-title {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  font-size: var(--p-fs-lead);
  font-weight: 700;
  color: var(--text);
  white-space: nowrap;
}
.batch-meta {
  margin-left: auto;
  font-size: var(--p-fs-dense);
  color: var(--text-3);
  white-space: nowrap;
}

/* —— Section 卡（§10.4 定稿） —— */
.section-card {
  margin-bottom: 16px;
  border-radius: 12px;
}

:deep(.el-card) {
  background-color: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
}

:deep(.el-card__header) {
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
  border-bottom: 1px solid var(--border);
  color: var(--text);
  font-weight: 700;
  font-size: var(--p-fs-small);
  padding: 10px 16px;
}

.card-desc {
  margin-left: 6px;
  font-size: var(--p-fs-micro);
  font-weight: 500;
  color: var(--text-3);
}

/* 趋势图并入汇总卡：分隔线 + 小标题 */
.trend-divider {
  margin: 14px 0 8px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
  font-size: var(--p-fs-micro);
  font-weight: 600;
  color: var(--text-3);
}

/* 正文维持 --text-3 口径，但图标是**图形对象**（WCAG 1.4.11 要 3:1，--text-3 白底实测
   只有 2.54:1，2026-11-29 教训），所以只提图标位到 --text-2。双主题同一 token 出口。 */
.trend-divider .el-icon {
  color: var(--text-2);
}

/* 表格主题统一走全局 element-plus-theme.css（与单文件表一致），
   不再局部覆写 --el-table-*（2026-08-30 用户反馈：风格与主题不一致） */

/* —— Site 矩阵合并格 —— */
.m-ratio {
  margin-left: 5px;
  font-size: var(--p-fs-micro);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
.m-na {
  color: var(--text-3);
}

/* T2 纯分隔：数字列 tabular-nums */
.detail-table {
  font-variant-numeric: tabular-nums;
}

.phase-detail-expand {
  padding: 12px 20px;
  background-color: var(--bg-2);
}

.detail-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 4px 0;
}

.detail-label {
  flex-shrink: 0;
  width: 96px;
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  text-align: right;
}

.detail-value {
  font-size: var(--p-fs-small);
  color: var(--text);
  word-break: break-all;
}

.detail-value.mono {
  font-family: var(--font-mono);
  font-size: var(--p-fs-dense);
}
</style>
