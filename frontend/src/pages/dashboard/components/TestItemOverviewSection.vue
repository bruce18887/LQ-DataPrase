<template>
  <div class="panel-card overview-card">
    <div class="panel-head panel-head--flex">
      <span class="panel-title"><el-icon aria-hidden="true"><MagicStick /></el-icon> 测试项总览</span>
      <span class="panel-desc">点击参数行跳转数据分析 · 表头全列可排序</span>
      <label class="ov-check">
        <input v-model="ignoreNoLimit" type="checkbox" /> 忽略无 Limit
      </label>
      <label class="ov-check">
        <input v-model="ignoreNoValue" type="checkbox" /> 忽略无测试值
      </label>
    </div>

    <!-- CPK 等级分布：一行四色堆叠比例条（取代饼图）；
         短段保底 min-width 且占比 <10% 时隐藏条内文字，完整读数由下方图例行承载 -->
    <div v-if="cpkSegments.length" class="cpk-strip">
      <span
        v-for="seg in cpkSegments"
        :key="seg.level"
        class="cpk-seg"
        :class="`cpk-seg--${seg.level.toLowerCase()}`"
        :style="{ flex: seg.count }"
        :title="`${seg.label} ${seg.count} 项 · ${seg.pct}%`"
      ><template v-if="Number(seg.pct) >= 10"><TierMark :shape="seg.shape" /> {{ seg.level }} · {{ seg.count }}</template></span>
    </div>
    <div v-if="cpkSegments.length" class="cpk-legend">
      <span v-for="seg in cpkSegments" :key="`legend-${seg.level}`" class="cpk-legend-item">
        <i class="cpk-dot" :class="`cpk-seg--${seg.level.toLowerCase()}`" />
        <TierMark :shape="seg.shape" /> {{ seg.level }} · {{ seg.count }} ({{ seg.pct }}%)
      </span>
    </div>

    <el-table
      :data="pagedRows"
      size="small"
      max-height="480"
      class="panel-table overview-table"
      scrollbar-always-on
      @sort-change="handleSortChange"
      @row-click="goToAnalysis"
    >
      <el-table-column prop="name" label="参数名称" min-width="170" fixed="left" show-overflow-tooltip sortable="custom">
        <template #default="{ row }">
          <span class="cell-param">{{ row.name }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="data_count" label="数据点数" width="90" align="right" sortable="custom" />
      <el-table-column prop="mean" label="Mean" width="110" align="right" sortable="custom">
        <template #default="{ row }">
          <span v-if="row.mean !== null">{{ fmtNum(row.mean) }} <span class="cell-unit">{{ row.unit }}</span></span>
          <span v-else class="cell-na">N/A</span>
        </template>
      </el-table-column>
      <el-table-column prop="std" label="STD" width="100" align="right" sortable="custom">
        <template #default="{ row }">
          <span v-if="row.std !== null">{{ fmtNum(row.std) }}</span>
          <span v-else class="cell-na">N/A</span>
        </template>
      </el-table-column>
      <el-table-column prop="min" label="Min" width="100" align="right" sortable="custom">
        <template #default="{ row }">
          <span v-if="row.min !== null">{{ fmtNum(row.min) }}</span>
          <span v-else class="cell-na">N/A</span>
        </template>
      </el-table-column>
      <el-table-column prop="max" label="Max" width="100" align="right" sortable="custom">
        <template #default="{ row }">
          <span v-if="row.max !== null">{{ fmtNum(row.max) }}</span>
          <span v-else class="cell-na">N/A</span>
        </template>
      </el-table-column>
      <!-- Range 列：极差 = max − min，后端同一组原始值相减后下发（4 位小数） -->
      <el-table-column prop="range" label="Range" width="100" align="right" sortable="custom">
        <template #default="{ row }">
          <span v-if="row.range !== null">{{ fmtNum(row.range) }}</span>
          <span v-else class="cell-na">N/A</span>
        </template>
      </el-table-column>
      <el-table-column prop="lsl" label="LSL" width="100" align="right" sortable="custom">
        <template #default="{ row }">
          <span v-if="row.lsl !== null">{{ fmtNum(row.lsl) }}</span>
          <span v-else class="cell-na">N/A</span>
        </template>
      </el-table-column>
      <el-table-column prop="usl" label="USL" width="100" align="right" sortable="custom">
        <template #default="{ row }">
          <span v-if="row.usl !== null">{{ fmtNum(row.usl) }}</span>
          <span v-else class="cell-na">N/A</span>
        </template>
      </el-table-column>
      <el-table-column prop="cpk" label="CPK" width="90" align="center" sortable="custom">
        <template #default="{ row }">
          <el-tag v-if="row.cpk !== null" :type="getCpkTagType(row.cpk_color)" size="small">{{ row.cpk.toFixed(2) }}</el-tag>
          <span v-else class="cell-na">N/A</span>
        </template>
      </el-table-column>
      <el-table-column prop="cpk_level" label="CPK Level" width="110" align="center" sortable="custom">
        <template #default="{ row }">
          <CpkBadge v-if="row.cpk_level" :level="row.cpk_level" />
          <span v-else class="cell-na">N/A</span>
        </template>
      </el-table-column>
      <!-- 总 Fail 列：该测试项失败的芯片数（含同时在其他项失败），
           分母为读数有限的芯片数；与右列并排，避免把「仅本项」误读成全部失败 -->
      <el-table-column prop="total_fail_count" label="Total Fail" width="120" align="center" sortable="custom">
        <template #default="{ row }">
          <span
            v-if="row.total_fail_count > 0"
            class="cell-fail"
            title="该测试项失败的芯片数（含同时在其他测试项失败的芯片）；分母为读数有限的芯片数"
          >{{ row.total_fail_count }} ({{ formatPercent(row.total_fail_percentage) }}%)</span>
          <span v-else class="cell-inactive" title="没有芯片在该测试项失败">0</span>
        </template>
      </el-table-column>
      <!-- Only Fail 列：只统计「全部测试项中只有该项失败」的芯片，
           分母为到达该测试项的有效芯片数；0 时显示 0 -->
      <el-table-column prop="fail_count" label="Only Fail" width="130" align="center" sortable="custom">
        <template #default="{ row }">
          <span
            v-if="row.fail_count > 0"
            class="cell-fail"
            title="仅统计全部测试项中只有该项失败的芯片；分母为到达该测试项的有效芯片数"
          >{{ row.fail_count }} ({{ formatPercent(row.percentage) }}%)</span>
          <span v-else class="cell-inactive" title="仅统计全部测试项中只有该项失败的芯片">0</span>
        </template>
      </el-table-column>
    </el-table>
    <div class="overview-footer">
      <span class="overview-total">共 {{ filteredRows.length }} 项 · 点击参数行跳转数据分析页
        <!-- 后端封顶说明：与前面「共 N 项」（卡头复选框过滤后的行数）是两回事 -->
        <span v-if="capHint" class="overview-cap-hint" data-overview-cap>{{ capHint }}</span>
      </span>
      <el-pagination
        v-model:current-page="page"
        :page-size="pageSize"
        :total="filteredRows.length"
        layout="total, prev, pager, next"
        background
        small
      />
    </div>

    <!-- Top 10 Only Fail 测试项：信息 chip 行（取代柱状图），点击跳转数据分析 -->
    <template v-if="topFailChips.length">
      <div class="ov-sub">
        <el-icon aria-hidden="true"><WarningFilled /></el-icon> Top 10 Only Fail 测试项
        <span>信息形式 · 点击跳转分析</span>
      </div>
      <div class="fail-chips">
        <button
          v-for="chip in topFailChips"
          :key="chip.name"
          type="button"
          class="fail-chip"
          @click="goToAnalysis(chip)"
        >{{ chip.name }} · {{ chip.fail_count }} ({{ formatPercent(chip.percentage) }}%)</button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRouter } from 'vue-router'
import { useAnalysisStore } from '../../../stores/analysis'
import { useSingleTabStore } from '../../../stores/analysisTabs'
import type { TestItemOverview } from '../../../types'
import CpkBadge from '../../../components/common/CpkBadge.vue'
// 档位图例复用 Task 1 的 TierMark（与 CpkBadge / YieldBadge 同一出口，形状不再各写一份）
import TierMark, { type TierShape } from '../../../components/icons/TierMark.vue'
import { MagicStick, WarningFilled } from '@element-plus/icons-vue'
import { formatPercent } from '../../../utils/chart-bar'
import { overviewCapHint } from '../utils/overviewCap'

const props = defineProps<{
  items: TestItemOverview[]
  fileId: number | null
  /** 截断前的参数数（后端 param_total） */
  paramTotal?: number
  /** 本次生效的显示上限（后端 top_n；null/缺省 = 不封顶） */
  topN?: number | null
}>()

const router = useRouter()
const analysisStore = useAnalysisStore()

const sortKey = ref<string | null>(null)
const sortOrder = ref<'ascending' | 'descending' | null>(null)
const page = ref(1)
const pageSize = 100  // 固定 100 条/页，不提供切换
// 卡头双复选框（用户定稿）：行级过滤，默认勾选
const ignoreNoLimit = ref(true)
const ignoreNoValue = ref(true)

/** 行级过滤：无 Limit（LSL/USL 皆缺）/ 无测试值（mean 缺失） */
const filteredRows = computed(() => {
  let list = props.items
  if (ignoreNoLimit.value) list = list.filter((r) => r.lsl !== null || r.usl !== null)
  if (ignoreNoValue.value) list = list.filter((r) => r.mean !== null)
  return list
})

/** 后端封顶说明（param_total > 实际下发行数时才非空） */
const capHint = computed(() => overviewCapHint({
  paramTotal: props.paramTotal,
  itemsCount: props.items.length,
  topN: props.topN,
}))

const sortedRows = computed(() => {
  const list = [...filteredRows.value]  // 默认保持后端原始测试项顺序
  if (!sortKey.value || !sortOrder.value) return list
  const dir = sortOrder.value === 'ascending' ? 1 : -1
  list.sort((a, b) => {
    const va = (a as any)[sortKey.value!]
    const vb = (b as any)[sortKey.value!]
    if (va == null) return 1   // null 恒排最后
    if (vb == null) return -1
    if (typeof va === 'number') return (va - vb) * dir
    return String(va).localeCompare(String(vb)) * dir
  })
  return list
})

const pagedRows = computed(() => {
  const start = (page.value - 1) * pageSize
  return sortedRows.value.slice(start, start + pageSize)
})

/** CPK 等级分布（A=check 绿 / B=circle 品牌 / C=diamond 琥珀 / D=tri-down 红，段宽按计数比例。
 *  形状走 Task 1 的共用出口 TierMark，`✓ ● ◆ ▼` 五个字符分属 U+2713/U+25CF/U+25C6/U+25BC，
 *  既不在声明字体栈里、也全在 Task 10 零 emoji 闸的禁则 range 内。） */
const CPK_META: Record<string, { shape: TierShape; label: string }> = {
  A: { shape: 'check', label: 'A 级' },
  B: { shape: 'circle', label: 'B 级' },
  C: { shape: 'diamond', label: 'C 级' },
  D: { shape: 'tri-down', label: 'D 级' },
}
const cpkSegments = computed(() => {
  const counts: Record<string, number> = {}
  for (const r of props.items) {
    const lv = (r.cpk_level || '').trim().charAt(0).toUpperCase()
    if (lv && CPK_META[lv]) counts[lv] = (counts[lv] || 0) + 1
  }
  const total = Object.values(counts).reduce((s, n) => s + n, 0)
  return ['A', 'B', 'C', 'D']
    .filter((lv) => counts[lv])
    .map((lv) => ({
      level: lv,
      shape: CPK_META[lv].shape,
      label: CPK_META[lv].label,
      count: counts[lv],
      pct: total > 0 ? ((counts[lv] / total) * 100).toFixed(1) : '0',
    }))
})

/** Top 10 Only Fail 信息 chip（降序，与表格行点击同源交互） */
const topFailChips = computed(() =>
  props.items
    .filter((t) => t.fail_count > 0)
    .sort((a, b) => b.fail_count - a.fail_count)
    .slice(0, 10)
)

function handleSortChange({ prop, order }: { prop: string; order: 'ascending' | 'descending' | null }) {
  sortKey.value = order ? prop : null
  sortOrder.value = order
  page.value = 1  // 排序变更重置到第一页
}

function goToAnalysis(row: TestItemOverview) {
  if (!props.fileId) return
  // 跳转只写「单文件分析」那一份上下文：其他 tab 的文件选择与它无关。
  // selectedParam 先于参数列表写入，由 useTabFileParams 的「预设参数仍在
  // 新列表里就保留」策略接住（列表加载后若不存在则回退首项）。
  const singleTab = useSingleTabStore()
  // presetFileId 与 DataManagement.analyzeFile 同一写法（2026-11-29 lessons 那条）：
  // 分析页被 keep-alive 缓存时它手上的 files 是旧快照，只写 fileId 会在候选面刷新完成前
  // 被回退成 files[0]/记忆文件。仪表板选的常是「最新那份」，而分析页旧快照还没有它 ——
  // 于是「点 A 落到 B」。预设保持权威到新列表到达；预设与当前已选同 id 时，
  // 该窗口还负责把空掉的参数列表补一发（见 composable 内的同 id 释放分支）。
  singleTab.presetFileId = props.fileId
  singleTab.fileId = props.fileId
  singleTab.selectedParam = row.name
  analysisStore.activeTab = 'single-param'
  router.push('/analysis')
}

function fmtNum(v: number): string {
  return v.toFixed(4)
}

function getCpkTagType(cpkColor: string | null): 'success' | 'warning' | 'danger' | 'info' {
  // 等级语义由后端按账号阈值算好后随 cpk_color 下发（apps/common/user_settings 的
  // A/B/C 三阈）。此前这里按写死的 1.67/1.33 自评，用户改阈值时同一行会出现
  // 「CpkBadge 已跟随、数值标签仍按默认」两套口径。
  switch (cpkColor) {
    case 'green':
      return 'success'
    case 'orange':
    case 'darkorange':
      return 'warning'
    case 'red':
      return 'danger'
    default:
      return 'info'
  }
}
</script>

<style scoped>
/* ================================================================
   Section 卡（§10.4 定稿：浅底带卡头）
   ================================================================ */
.panel-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.panel-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--p-fs-small);
  font-weight: 700;
  color: var(--text);
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
  flex-shrink: 0;
}
.panel-head--flex {
  flex-wrap: wrap;
}
.panel-title {
  font-size: var(--p-fs-small);
  font-weight: 700;
}
.panel-desc {
  font-size: var(--p-fs-micro);
  font-weight: 500;
  color: var(--text-3);
}
.panel-table {
  flex: 1;
  min-height: 0;
}

/* ================================================================
   卡头双复选框（行级过滤）
   ================================================================ */
.ov-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  font-size: var(--p-fs-dense);
  font-weight: 500;
  color: var(--text-2);
  cursor: pointer;
  white-space: nowrap;
}
.ov-check + .ov-check { margin-left: 4px; }
.ov-check input {
  accent-color: var(--brand);
  width: 14px;
  height: 14px;
  cursor: pointer;
}

/* ================================================================
   CPK 等级堆叠比例条
   ================================================================ */
.cpk-strip {
  display: flex;
  height: 22px;
  margin: 12px 16px 0;
  border-radius: 6px;
  overflow: hidden;
  font-size: var(--p-fs-micro);
  font-weight: 700;
  color: var(--text-inverse);
  box-shadow: var(--shadow-sm);
}
.cpk-seg {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  white-space: nowrap;
  overflow: hidden;
  font-variant-numeric: tabular-nums;
  cursor: default;
  /* 短段保底可见宽（2026-08-30 用户反馈：短 CPK 段被压缩到几乎不可见） */
  min-width: 10px;
}
.cpk-seg--a { background: var(--success); }
.cpk-seg--b { background: var(--brand); }
.cpk-seg--c { background: var(--warn); }
.cpk-seg--d { background: var(--error); }

/* 图例行：短段条内文字隐藏后仍可读全量计数/占比 */
.cpk-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin: 7px 16px 0;
  font-size: var(--p-fs-micro);
  font-weight: 600;
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}
.cpk-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.cpk-dot {
  width: 9px;
  height: 9px;
  border-radius: 3px;
}

/* ================================================================
   Overview specifics
   ================================================================ */
.overview-card {
  margin-bottom: 14px;
}
.overview-table :deep(.el-table__row) {
  cursor: pointer;
}
.cell-param {
  color: var(--brand);
  font-weight: 600;
}
.cell-param:hover {
  text-decoration: underline;
}
.cell-fail {
  color: var(--error);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.cell-inactive {
  color: var(--text-3);
}
.cell-na {
  color: var(--text-3);
}
.cell-unit {
  color: var(--text-3);
  font-size: var(--p-fs-micro);
}
.overview-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-top: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
}
.overview-total {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
}

/* 封顶说明（与 .param-count-hint / .preview-more 同族）：两主题都只走语义 token */
.overview-cap-hint {
  margin-left: 8px;
  font-size: var(--p-fs-micro);
  color: var(--text-3);
}

/* ================================================================
   Top 10 Only Fail 信息 chip 行
   ================================================================ */
.ov-sub {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 14px 16px 0;
  font-size: var(--p-fs-dense);
  font-weight: 700;
  color: var(--text);
}
.ov-sub span {
  font-size: var(--p-fs-micro);
  font-weight: 500;
  color: var(--text-3);
}
.fail-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin: 8px 16px 14px;
}
.fail-chip {
  font: inherit;
  font-size: var(--p-fs-micro);
  font-weight: 600;
  padding: 3px 10px;
  border: none;
  border-radius: 999px;
  background: color-mix(in srgb, var(--error) 10%, transparent);
  color: var(--error);
  cursor: pointer;
  font-variant-numeric: tabular-nums;
}
.fail-chip:hover {
  background: color-mix(in srgb, var(--error) 18%, transparent);
}
</style>
