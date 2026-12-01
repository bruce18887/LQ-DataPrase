<template>
  <div class="audit-log">
    <!-- 统计带：口径是后端固定的“近 N 个自然日”，与下面那张表的筛选**解耦** ——
         管理员改筛选是为了查某一段，不该顺手把这排数字也改掉。取数失败只把这一条换成
         “统计不可用”，表格照旧能用：统计是锦上添花，不能让一次聚合查询的失败把取证的主通路拖黑。 -->
    <section class="audit-summary" data-testid="audit-summary">
      <div v-if="summaryError" class="audit-summary__error">统计不可用</div>
      <div v-else class="audit-summary__items">
        <div class="audit-summary__item">
          <span class="audit-summary__label">近 {{ summary?.window_days ?? 7 }} 天事件</span>
          <strong class="audit-summary__value" data-testid="audit-summary-total">{{ summary?.total ?? '—' }}</strong>
        </div>
        <div class="audit-summary__item">
          <span class="audit-summary__label">登录失败</span>
          <strong class="audit-summary__value audit-summary__value--danger">{{ summary?.login_failures ?? '—' }}</strong>
        </div>
        <div class="audit-summary__item">
          <span class="audit-summary__label">账号锁定</span>
          <strong class="audit-summary__value audit-summary__value--warn">{{ summary?.account_locks ?? '—' }}</strong>
        </div>
        <div class="audit-summary__item">
          <span class="audit-summary__label">账号变更</span>
          <strong class="audit-summary__value audit-summary__value--info">{{ summary?.account_changes ?? '—' }}</strong>
        </div>
      </div>
    </section>

    <el-form
      :model="filters"
      inline
      class="audit-filter-form"
      @submit.prevent="applyFilters"
    >
      <AdminPageToolbar>
        <template #left>
          <!-- data-testid 仍挂 el-form-item：ElInput 是 inheritAttrs:false 且把 attrs 并到原生
               input 上，挂 el-input 上时「[data-testid] input」会命中 0 个；非 filterable 的
               el-select 点外层 .el-select，不点那个被排出文档流的 input。 -->
          <el-form-item label="事件" data-testid="audit-event">
            <el-select
              v-model="filters.event"
              clearable
              placeholder="全部事件"
              class="admin-filter-select"
            >
              <el-option
                v-for="(label, code) in AUDIT_EVENT_LABELS"
                :key="code"
                :label="label"
                :value="code"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="账号" data-testid="audit-username">
            <el-input
              v-model="filters.username"
              placeholder="操作者或目标账号"
              clearable
              :maxlength="USERNAME_QUERY_MAX"
              class="admin-filter-input"
            />
          </el-form-item>
          <el-form-item label="起" data-testid="audit-date-from">
            <el-date-picker
              v-model="filters.dateFrom"
              type="date"
              value-format="YYYY-MM-DD"
              placeholder="开始日期"
              class="admin-filter-date"
            />
          </el-form-item>
          <el-form-item label="止" data-testid="audit-date-to">
            <el-date-picker
              v-model="filters.dateTo"
              type="date"
              value-format="YYYY-MM-DD"
              placeholder="结束日期"
              class="admin-filter-date"
            />
          </el-form-item>
          <el-button data-testid="audit-reset" @click="resetFilters"><el-icon><RefreshLeft /></el-icon><span>重置</span></el-button>
        </template>
        <template #right>
          <!-- 快捷区间只填日期两格再复用同一条 applyFilters：另开一条“按区间查”的通路就等于
               第二份查询构造，两边的归一化（空值收口、页码回 1）迟早各说各话。 -->
          <el-button-group>
            <el-button size="small" @click="setQuickRange(1)">今日</el-button>
            <el-button size="small" @click="setQuickRange(7)">近 7 天</el-button>
            <el-button size="small" @click="setQuickRange(30)">近 30 天</el-button>
          </el-button-group>
          <el-button type="primary" native-type="submit" data-testid="audit-query"><el-icon><Search /></el-icon><span>查询</span></el-button>
        </template>
      </AdminPageToolbar>
    </el-form>

    <el-card class="table-card">
      <!-- 头行给的是「这张表现在是什么」与一次原地重取：翻页器里的 total 在卡片底部，
           管理员滚到第一屏时看不见它，而“共 N 条”恰恰决定要不要继续往下翻。 -->
      <div class="audit-table-header">
        <span>审计记录 <em>共 {{ total }} 条</em></span>
        <el-button size="small" :loading="loading" data-testid="audit-refresh" @click="refresh"><el-icon><Refresh /></el-icon><span>刷新</span></el-button>
      </div>

      <el-table v-loading="loading" :data="rows" class="audit-table" data-testid="audit-table" row-key="id" scrollbar-always-on>
        <!-- 空态分两句话写：一次失败的请求留下的「暂无符合条件的审计记录」是在告诉管理员
             「系统查过了，这条件底下没有案子」，而事实是查询根本没成功。取证页上这句谎
             比空表格坏得多，所以 errored 必须由 load() 自己置位/复位（判据：e2e/admin/audit.spec.ts
             的倒置日期区间那一腿 —— 后端对 date_from >= date_to 抛 400）。 -->
        <template #empty>
          <Empty
            v-if="!loading"
            :description="errored ? '审计记录加载失败，请调整条件后重试' : '暂无符合条件的审计记录'"
          >
            <el-button size="small" type="primary" @click="resetFilters">重置筛选</el-button>
          </Empty>
        </template>
        <el-table-column type="expand">
          <template #default="{ row }">
            <!-- 展开行分两层读：上面是摊平的键值网格（一眼看清改了什么），下面把原始 JSON
                 收进折叠区（取证要原文，但默认不占一屏）。网格的值与摘要那一行同走 renderValue，
                 两处读法不会各说各话。 -->
            <div class="detail-grid">
              <template v-for="entry in auditDetailEntries(row.detail)" :key="entry.key">
                <span class="detail-grid__key">{{ entry.key }}</span>
                <span class="detail-grid__value">{{ entry.value }}</span>
              </template>
            </div>
            <el-collapse class="detail-raw">
              <el-collapse-item title="原始 JSON" name="raw">
                <pre class="detail-json">{{ auditDetailJson(row.detail) }}</pre>
              </el-collapse-item>
            </el-collapse>
          </template>
        </el-table-column>
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ formatAuditTime(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="事件" width="150">
          <template #default="{ row }">
            <!-- 事件标签单独挂 testid：e2e 不再按列位（td:nth-child）抓，重排列序不会让判据失明。
                 色调由 auditEventTone 给档、颜色由 CSS 语义 token 解，dark/light 两套主题各认各的。 -->
            <span
              class="audit-event-tag"
              :class="`audit-event-tag--${auditEventTone(row.event)}`"
              data-testid="audit-event-cell"
            >{{ auditEventLabel(row.event) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作者" min-width="140">
          <template #default="{ row }">{{ row.actor_username || AUDIT_PLACEHOLDER }}</template>
        </el-table-column>
        <el-table-column label="目标账号" min-width="140">
          <template #default="{ row }">{{ row.target_username || AUDIT_PLACEHOLDER }}</template>
        </el-table-column>
        <el-table-column label="IP" width="140">
          <template #default="{ row }">{{ row.ip_address || AUDIT_PLACEHOLDER }}</template>
        </el-table-column>
        <el-table-column label="详情摘要" min-width="240">
          <template #default="{ row }">
            <span class="detail-summary">{{ summarizeDetail(row.detail) }}</span>
          </template>
        </el-table-column>
      </el-table>

      <div class="audit-pagination">
        <el-pagination
          background
          layout="total, sizes, prev, pager, next"
          :current-page="filters.page"
          :page-size="filters.pageSize"
          :page-sizes="pageSizes"
          :total="total"
          @current-change="onPageChange"
          @size-change="onSizeChange"
        />
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'

// 工具条三颗：重置=RefreshLeft（对齐 FileSearchBar.vue:33）、查询=Search（留文字）、
// 刷新=Refresh（对齐 BatchSummaryBar.vue:20）
import { Refresh, RefreshLeft, Search } from '@element-plus/icons-vue'

import { auditApi, type AuditEventRow, type AuditSummary } from '../../api/audit'
import {
  AUDIT_PAGE_SIZE_DEFAULT,
  AUDIT_PAGE_SIZE_MAX,
  AUDIT_EVENT_LABELS,
  AUDIT_PLACEHOLDER,
  USERNAME_QUERY_MAX,
  auditDetailEntries,
  auditDetailJson,
  auditEventLabel,
  auditEventTone,
  buildAuditQuery,
  defaultAuditFilters,
  formatAuditTime,
  summarizeDetail,
  type AuditFilters,
} from '../../utils/audit'

import Empty from '../../components/common/Empty.vue'

import AdminPageToolbar from './components/AdminPageToolbar.vue'

/**
 * 每页条数候选：20 是 DRF 的全局 PAGE_SIZE（config/settings/base.py:214-215，本端点的分页类
 * 没覆写 page_size 之外的字段），刻意**不**进 utils/audit 那对被后端源码钉住的常量；
 * 50 与 100 一律由 AUDIT_PAGE_SIZE_DEFAULT / AUDIT_PAGE_SIZE_MAX 推出 —— 在这里抄字面量
 * 就是把 Task 9 刚消灭的第二副本搬回组件（那两个数在 test/unit/audit.spec.ts 里对的是
 * apps/accounts/views.py 刮来的值）。判据在同目录之外的 test/unit/auditFormat.spec.ts
 * （剥注释扫本文件：三个常量名必须在、`[20, 50, 100]` 与 maxlength 的字面量必须不在）。
 * 这里是个普通常量而不是 computed：三个依赖全是模块级常量，包一层只多一个 ref 与一次求值。
 */
const pageSizes = [20, AUDIT_PAGE_SIZE_DEFAULT, AUDIT_PAGE_SIZE_MAX]

const rows = ref<AuditEventRow[]>([])
const total = ref(0)
const loading = ref(false)
const errored = ref(false)
/** 统计带自己的三态：null + summaryError 是“拿不到”，null + !summaryError 只在首屏那一瞬。 */
const summary = ref<AuditSummary | null>(null)
const summaryError = ref(false)
/** 表单态与纯层契约同一份类型：日期两格可为 null，清空时 EP 交回的就是 null。 */
const filters = reactive<AuditFilters>({ ...defaultAuditFilters() })

async function load() {
  loading.value = true
  errored.value = false
  try {
    const { data } = await auditApi.listEvents(buildAuditQuery(filters))
    // 信封的四个键（count/next/previous/results）由 T1 钉着（test/backend/test_audit_api.py:68
    // 的 PAGE_KEYS，与那条整页走查），这里的类型也是两个非可选项。兜 `?? []` 不会更稳，只会把
    // 「后端给了个不该给的东西」变成一次安静的空表；`?? rows.length` 更坏 —— 一个畸形响应会被
    // 粉饰成「共 N 条、正好一页」，翻页器看着自洽却永远只有一页。坏形状要响在 catch 里（errored
    // 会把它说成「加载失败」），不能静悄悄变成「这一条件下没有记录」。
    rows.value = data.results
    total.value = data.count
  } catch {
    // 失败提示由 axios 拦截器统一弹出（api/index.ts 的 toastError），这里只把行集清空；
    // 筛选条件一律保留，管理员改一下就能原地重试，而不是被一次网络抖动打回默认条件。
    errored.value = true
    rows.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

/**
 * 统计带与列表是两条独立的取数：任何一边失败都不该让另一边跟着变空。
 * 失败只把 `summaryError` 立起来（模板里换成“统计不可用”），不复用 `load()` 的 errored ——
 * 那句“审计记录加载失败”说的是表格，说给统计带就是在冤枉一次成功的列表请求。
 */
async function loadSummary() {
  summaryError.value = false
  try {
    const { data } = await auditApi.getSummary()
    summary.value = data
  } catch {
    summary.value = null
    summaryError.value = true
  }
}

/** 原地重取两路：这是唯一会同时刷新统计与列表的动作（改筛选只重取列表）。 */
function refresh() {
  load()
  loadSummary()
}

/**
 * 快捷区间只做“把日期两格填好再查询”，窗口按**本地日历天**往回数：近 7 天 = 今天与往前 6 天，
 * 与后端统计带那套“近 7 个自然日”同口径。日期值走 value-format 那个 `YYYY-MM-DD` 形状，
 * 于是 buildAuditQuery 那边不会再见到半截日期。
 */
function setQuickRange(days: number) {
  const end = new Date()
  const start = new Date()
  start.setDate(end.getDate() - (days - 1))
  filters.dateFrom = toDay(start)
  filters.dateTo = toDay(end)
  applyFilters()
}

function toDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function applyFilters() {
  filters.page = 1
  load()
}

function resetFilters() {
  Object.assign(filters, defaultAuditFilters())
  load()
}

function onPageChange(page: number) {
  filters.page = page
  load()
}

function onSizeChange(size: number) {
  filters.pageSize = size
  filters.page = 1
  load()
}

onMounted(() => {
  load()
  loadSummary()
})
</script>

<style scoped>
.audit-log {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 统计带：一块卡片，四格等宽呼吸。全部走语义 token，dark/light 由 token 自己切换。 */
.audit-summary {
  display: flex;
  padding: 12px 16px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
}

.audit-summary__items {
  display: flex;
  flex-wrap: wrap;
  gap: 24px;
  width: 100%;
}

.audit-summary__item {
  display: grid;
  gap: 4px;
  min-width: 120px;
}

.audit-summary__label {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.audit-summary__value {
  color: var(--text);
  font-size: var(--p-fs-title);
  font-variant-numeric: tabular-nums;
}

/* 三个修饰档只换前景色：数字本身仍读 --text 的字重与字号，避免“红的更大”那种错觉。 */
.audit-summary__value--danger {
  color: var(--error);
}

.audit-summary__value--warn {
  color: var(--warn);
}

.audit-summary__value--info {
  color: var(--info);
}

.audit-summary__error {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.audit-filter-form :deep(.el-form-item) {
  margin: 0;
}

.audit-table-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  color: var(--text);
  font-size: var(--p-fs-small);
}

.audit-table-header em {
  margin-left: 6px;
  color: var(--text-2);
  font-style: normal;
  font-size: var(--p-fs-dense);
}

.audit-pagination {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}

/* 事件格：胶囊标签，底色由语义色按 12% 混进当前主题的透明层，两套主题各自成立。 */
.audit-event-tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: var(--p-fs-dense);
}

.audit-event-tag--success {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 12%, transparent);
}

.audit-event-tag--danger {
  color: var(--error);
  background: color-mix(in srgb, var(--error) 12%, transparent);
}

.audit-event-tag--warn {
  color: var(--warn);
  background: color-mix(in srgb, var(--warn) 12%, transparent);
}

.audit-event-tag--info {
  color: var(--info);
  background: color-mix(in srgb, var(--info) 12%, transparent);
}

.audit-event-tag--neutral {
  color: var(--text-2);
  background: color-mix(in srgb, var(--text-2) 10%, transparent);
}

/* 展开行的键值网格：键列给固定上限，值列吃掉余量并允许长串折行（over-anywhere 而不是 break-all）。 */
.detail-grid {
  display: grid;
  grid-template-columns: minmax(120px, 200px) 1fr;
  gap: 6px 16px;
  padding: 12px 16px;
}

.detail-grid__key {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-weight: 600;
}

.detail-grid__value {
  color: var(--text);
  font-size: var(--p-fs-dense);
  overflow-wrap: anywhere;
}

/* 原始 JSON 收在折叠区里，默认不占一屏；展开后才铺开整份原文。 */
.detail-raw {
  padding: 0 16px 12px;
  border-top: none;
}

/* 摘要那一格不折行、不撑破列宽：预算 120 个字符那道截断在 utils/audit 的 summarizeDetail 里 */
.detail-summary {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.detail-json {
  margin: 0;
  padding: 12px 16px;
  background: var(--bg-3);
  color: var(--text);
  border-radius: 8px;
  font-size: var(--p-fs-dense);
  font-family: var(--font-mono);
  white-space: pre-wrap;
  word-break: break-all;
}

:deep(.el-card) {
  background-color: var(--bg-2);
  border: 1px solid var(--border-2);
  border-radius: 8px;
}

:deep(.el-input__wrapper) {
  background-color: var(--bg);
  border-radius: 8px;
  box-shadow: 0 0 0 1px var(--border-2) inset;
}

/* 本仓装的 element-plus 2.14.0 里，select 的触发区用的是它自己的 .el-select__wrapper：
 * theme-chalk/el-select.css 里有这个类，而 `.el-select .el-input__wrapper` 一条规则都没有 ⇒
 * 旧写法恒不命中。全局 night 覆写在 src/styles/element-plus-theme.css 的选择器段，同样只认
 * .el-select__wrapper；这里保留 light 主题的底色基线。 */
:deep(.el-select__wrapper) {
  background-color: var(--bg);
  border-radius: 8px;
  box-shadow: 0 0 0 1px var(--border-2) inset;
}
</style>
