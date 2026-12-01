<template>
  <div class="admin-files">
    <!-- 三页共同骨架「统计带 → 工具条 → 内容卡」（设计 §5.1）：统计带压在工具条之上，
         引导句里的「先选择用户」才与选择器的实际位置一致（审计页同序）。
         未选用户时不摆一排 '--'，改成一句引导。四格的来源要分清 —— 前三个体积来自 usage
         （口径唯一来源在 apps/datafiles/storage_usage.py：数据树 / 作业产物树 / 两者之和），
         文件数与格式分布来自 /admin/files/stats/。
         取数失败只让这一条说「统计不可用」，表格照旧能用：统计是锦上添花，不能让一次聚合
         查询的失败把取证的主通路拖黑（同 AuditLogPage 的统计带）。 -->
    <section class="admin-files-summary" data-testid="admin-files-summary">
      <p v-if="ownerId === null" class="admin-files-summary__hint">先选择一个用户，查看其占用与文件</p>
      <template v-else>
        <!-- admin-files-kpis 挂在四格容器上：Task 1 起的 e2e 契约按它读标签与数值，
             版式从「一排 KPI 胶囊」换成统计带后 testid 不挪窝。 -->
        <div class="admin-files-summary__items" data-testid="admin-files-kpis">
          <div class="admin-files-summary__item">
            <span class="admin-files-summary__label">数据体积</span>
            <strong class="admin-files-summary__value" data-testid="admin-files-data-bytes">{{ kpis[0].value }}</strong>
          </div>
          <div class="admin-files-summary__item">
            <span class="admin-files-summary__label">作业产物体积</span>
            <strong class="admin-files-summary__value" data-testid="admin-files-jobs-bytes">{{ kpis[1].value }}</strong>
          </div>
          <div class="admin-files-summary__item">
            <span class="admin-files-summary__label">总占用</span>
            <strong class="admin-files-summary__value" data-testid="admin-files-total-bytes">{{ kpis[2].value }}</strong>
          </div>
          <div class="admin-files-summary__item">
            <span class="admin-files-summary__label">文件数</span>
            <strong class="admin-files-summary__value">{{ stats?.file_count ?? '—' }}</strong>
          </div>
        </div>
        <p v-if="statsError" class="admin-files-summary__hint">统计不可用</p>
        <div v-else-if="formatStats.length" class="admin-files-summary__formats" data-testid="admin-files-format-stats">
          <span v-for="item in formatStats" :key="item.format" class="admin-files-format-chip">
            {{ item.format }} <strong>{{ item.count }}</strong>
          </span>
        </div>
      </template>
    </section>

    <AdminUserUsageTable
      :users="users"
      :loading="usersLoading"
      :error="usersErrored"
      :selected-id="ownerId"
      @select="ownerId = $event"
    />

    <el-form :model="filters" inline class="admin-files-filter" @submit.prevent="applySearch">
      <AdminPageToolbar>
        <template #left>
          <!-- data-testid 挂在 el-form-item 上（与 AuditLogPage 同约定）：ElInput/ElSelect 的
               attrs 落点由 EP 决定，挂控件上时「[data-testid] input」会数到 0 个。 -->
          <el-form-item label="用户" data-testid="admin-files-user">
            <el-select
              v-model="ownerId"
              filterable
              :loading="usersLoading"
              placeholder="选择要查看的用户"
              class="admin-filter-select admin-files-user-select"
            >
              <el-option
                v-for="u in users"
                :key="u.id"
                :label="userOptionLabel(u)"
                :value="u.id"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="搜索" data-testid="admin-files-search">
            <el-input
              v-model="filters.search"
              clearable
              placeholder="文件名 / 测试程序 / 批次 / 标签"
              class="admin-filter-input"
            />
          </el-form-item>
        </template>
        <template #right>
          <!-- 查询与刷新收进右侧按钮组（设计 §5.2）：左槽只留筛选控件，两个动作聚在一处
               ——「按当前条件查」与「重取统计+列表」并排，才读得出它们不是同一件事。 -->
          <el-button-group>
            <el-button native-type="submit" data-testid="admin-files-query"><el-icon><Search /></el-icon><span>查询</span></el-button>
            <el-button :loading="busy" data-testid="admin-files-refresh" @click="refresh"><el-icon><Refresh /></el-icon><span>刷新</span></el-button>
          </el-button-group>
        </template>
      </AdminPageToolbar>
    </el-form>

    <p v-if="usersErrored" class="admin-files__hint">
      用户清单加载失败，可选账号暂不可用（点「刷新」重试）
    </p>

    <el-card class="table-card">
      <!-- 卡头只说「这张表现在是什么」。未选用户时 total 恒 0，那句「共 0 条」会被读成
           「查过了，没有文件」—— 与下面的空态引导自相矛盾，所以只在选中用户后报数。 -->
      <div class="admin-files-table-header">
        <span>文件清单<em v-if="ownerId !== null">共 {{ total }} 条</em></span>
      </div>

      <el-table
        v-loading="loading"
        :data="rows"
        class="admin-files-table"
        data-testid="admin-files-table"
        row-key="id"
        scrollbar-always-on
      >
        <template #empty>
          <Empty v-if="!loading" :description="emptyText" />
        </template>
        <el-table-column prop="filename" label="文件名" min-width="280" show-overflow-tooltip>
          <template #default="{ row }">
            {{ row.filename }}
            <el-tag v-if="row.is_hidden" size="small" type="info" effect="plain">已隐藏</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="产品" min-width="140">
          <template #default="{ row }">
            <!-- 小标签与数据管理页的产品列同形（FileListTable.vue 的 v-if/placeholder 两分支）：
                 空值仍给 PLACEHOLDER，不用空标签占位 —— 否则「没解析出产品」会长得像一个值。 -->
            <el-tag v-if="row.product_code" size="small" type="info" effect="plain">
              {{ row.product_code }}
            </el-tag>
            <template v-else>{{ PLACEHOLDER }}</template>
          </template>
        </el-table-column>
        <el-table-column label="格式" width="140">
          <template #default="{ row }">
            <!-- 中性胶囊：格式是事实标签，不给语义色 —— 本仓的琥珀/红绿都代表状态，这里没有状态。 -->
            <span class="admin-files-format-tag">{{ row.format_type }}</span>
          </template>
        </el-table-column>
        <el-table-column label="大小" width="120" align="right">
          <template #default="{ row }">
            <span class="admin-files-num">{{ formatSize(row.file_size ?? 0) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="上传时间" width="170">
          <template #default="{ row }">
            <span class="admin-files-num">{{ formatTime(row.created_at) }}</span>
          </template>
        </el-table-column>
        <!-- 刻意没有操作列：本页只读。查看/下载/删除/编辑都不属于它 —— 要操作请去数据管理页
             （那里按 owner=当前用户过滤，管理员也不能代劳）。 -->
      </el-table>

      <div class="admin-files-pagination">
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
import { computed, onMounted, reactive, ref, watch } from 'vue'

// 工具条两颗：查询=Search（留文字，约束 4）、刷新=Refresh（对齐 BatchSummaryBar.vue:20）
import { Refresh, Search } from '@element-plus/icons-vue'

import { adminFilesApi, type AdminFileStats, type AdminUserUsage } from '../../api/adminFiles'
import { datafilesApi } from '../../api/datafiles'
import type { DataFile } from '../../types'
import { visibleFormatStats } from '../../utils/adminFileStats'
import { usageBytesText } from '../../utils/diskUsage'
import { formatSize, formatTime } from '../../utils/format'

import Empty from '../../components/common/Empty.vue'

import AdminPageToolbar from './components/AdminPageToolbar.vue'
import AdminUserUsageTable from './components/AdminUserUsageTable.vue'

/** 列表信封（DRF PageNumberPagination）：count 是筛选后的总条数，不是当页条数。 */
interface FilePage {
  count: number
  results: DataFile[]
}

const PLACEHOLDER = '--'
const DEFAULT_PAGE_SIZE = 20
const pageSizes = [DEFAULT_PAGE_SIZE, 50, 100]

const users = ref<AdminUserUsage[]>([])
const usersLoading = ref(false)
const usersErrored = ref(false)
const ownerId = ref<number | null>(null)

const rows = ref<DataFile[]>([])
const total = ref(0)
const loading = ref(false)
const errored = ref(false)
const filters = reactive({ search: '', page: 1, pageSize: DEFAULT_PAGE_SIZE })

/** 统计带自己的三态：null + statsError 是「拿不到」，null + !statsError 只在首屏那一瞬。 */
const stats = ref<AdminFileStats | null>(null)
const statsError = ref(false)
const formatStats = computed(() => visibleFormatStats(stats.value?.by_format ?? {}))

const busy = computed(() => loading.value || usersLoading.value)

const selectedUser = computed(
  () => users.value.find((u) => u.id === ownerId.value) ?? null,
)
const usage = computed(() => selectedUser.value?.usage ?? null)

/**
 * 三颗体积文案只认 usageBytesText 的形状（GB 封顶，null ⇒ '--'），口径唯一来源在
 * KPI 那三个数各对应一个子树：数据树 / 作业产物树 / 两者之和，见 apps/datafiles/storage_usage.py。
 *
 * 形状只留 `value`：统计带四格不同构（第四格「文件数」来自 stats 而不是 usage），
 * 所以标签与 testid 内联在模板里、不 v-for；`kpis[0..2].value` 是模板与这里的唯一接口。
 */
const kpis = computed(() => [
  { value: usageBytesText(usage.value?.bytes) },
  { value: usageBytesText(usage.value?.jobs_bytes) },
  { value: usageBytesText(usage.value?.total_bytes) },
])

/**
 * 三种空态必须长得不一样（同 AuditLogPage 的「别把失败说成没有」）：
 * 未选用户是「还没查」，加载失败是「查没成」，其余才是「这个用户没有文件」。
 */
const emptyText = computed(() => {
  if (ownerId.value === null) return '请先选择一个用户'
  if (errored.value) return '文件清单加载失败，请稍后重试'
  return '该用户没有文件'
})

/** 下拉候选：用户名是唯一标识，显示名只做辅助（空显示名就不画空括号）。 */
function userOptionLabel(u: AdminUserUsage): string {
  return u.display_name ? `${u.username}（${u.display_name}）` : u.username
}

async function loadUsers() {
  usersLoading.value = true
  usersErrored.value = false
  try {
    const { data } = await adminFilesApi.listUsers()
    users.value = data.results
    // 选中的人被停用/删掉时（清单只列启用账号）回到「未选」，而不是留一个查不到 id。
    if (ownerId.value !== null && !users.value.some((u) => u.id === ownerId.value)) {
      ownerId.value = null
    }
  } catch {
    // 提示由 axios 拦截器统一弹出；这里只把候选清空并把失败说出来（见模板的 hint）。
    usersErrored.value = true
    users.value = []
    ownerId.value = null
  } finally {
    usersLoading.value = false
  }
}

/**
 * 统计与列表是两条独立的取数：任何一边失败都不该让另一边跟着变空。
 * 先清空再取 —— 切换用户时旧用户的文件数/格式分布不许在新用户下多留一帧；
 * 晚到的旧响应按 ownerId 丢弃（函数体里那个 `requested`）。
 *
 * 口径三条（Task 3 的接口契约）：`file_count` 含隐藏文件，与 list 的 `include_hidden: 1`
 * 一致；`by_format` 只含非零键、空用户是 `{}`（故不假设四个格式都在，空数组就不画芯片行）；
 * 未知/已删用户返回 200 + 全 0，不能拿它当用户存在性判据 —— ownerId 只能来自 users 下拉，
 * 已天然满足「只对清单里的用户调 stats」。
 */
async function loadStats() {
  // 先记下这次是为谁取的：切用户很可能连续发两条 stats，先发的那条晚回来时
  // 不许把它的数字写到新用户名下（后端无取消通道，只能在这里按 ownerId 丢弃）。
  const requested = ownerId.value
  stats.value = null
  statsError.value = false
  if (requested === null) return
  try {
    const { data } = await adminFilesApi.getStats(requested)
    if (ownerId.value !== requested) return
    stats.value = data
  } catch {
    if (ownerId.value !== requested) return
    statsError.value = true
  }
}

async function loadFiles() {
  if (ownerId.value === null) {
    rows.value = []
    total.value = 0
    errored.value = false
    return
  }
  loading.value = true
  errored.value = false
  try {
    const resp = await datafilesApi.listFiles({
      owner_id: ownerId.value,
      page: filters.page,
      page_size: filters.pageSize,
      search: filters.search.trim(),
      ordering: '-created_at',
      include_hidden: 1,
    })
    // 坏形状必须响在 catch 里：`?? []` 会把「后端给了个不该给的东西」粉饰成一次安静的空表。
    const page = resp.data as FilePage
    rows.value = page.results
    total.value = page.count
  } catch {
    errored.value = true
    rows.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

watch(ownerId, () => {
  filters.page = 1
  loadStats()
  loadFiles()
})

function applySearch() {
  filters.page = 1
  loadFiles()
}

function onPageChange(page: number) {
  filters.page = page
  loadFiles()
}

function onSizeChange(size: number) {
  filters.pageSize = size
  filters.page = 1
  loadFiles()
}

async function refresh() {
  await loadUsers()
  if (ownerId.value !== null) {
    await loadStats()
    await loadFiles()
  }
}

onMounted(loadUsers)
</script>

<style scoped>
.admin-files-filter :deep(.el-form-item) {
  margin: 0;
}

/* 用户名 + 中文显示名比 160px 的下拉基准宽；三类的选择器才压得住工具栏壳的规则。 */
.admin-files :deep(.admin-files-user-select.admin-filter-select) {
  width: 240px;
}

.admin-files__hint {
  margin: 0 0 var(--p-space-2);
  color: var(--warn);
  font-size: var(--p-fs-small);
}

/* 统计带：一块卡片、细分隔、指标等距。全部走语义 token，dark/light 由 token 自己切换。 */
.admin-files-summary {
  display: flex;
  flex-direction: column;
  gap: var(--p-space-2);
  margin-bottom: var(--p-space-3);
  padding: var(--p-space-3) var(--p-space-4);
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
}

.admin-files-summary__items {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-space-5);
}

.admin-files-summary__item {
  display: grid;
  gap: var(--p-space-1);
  min-width: 120px;
}

.admin-files-summary__label {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.admin-files-summary__value {
  color: var(--text);
  font-size: var(--p-fs-title);
  font-variant-numeric: tabular-nums;
}

.admin-files-summary__hint {
  margin: 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.admin-files-summary__formats {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-space-2);
}

/* 格式芯片：边框 + 浅底的中性胶囊，数值走 --text 并等宽，与右侧的体积数字同一个读法。 */
.admin-files-format-chip {
  display: inline-flex;
  align-items: baseline;
  gap: var(--p-space-1);
  padding: 1px var(--p-space-2);
  border: 1px solid var(--border-2);
  border-radius: 999px;
  background: var(--bg-2);
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.admin-files-format-chip strong {
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

/* 卡头：浅底带 + 底分隔，只说「这张表是什么」。 */
.admin-files-table-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-3);
  padding: var(--p-space-2) var(--p-space-3);
  color: var(--text);
  font-size: var(--p-fs-small);
  border-bottom: 1px solid var(--border-2);
}

.admin-files-table-header em {
  margin-left: var(--p-space-1);
  color: var(--text-2);
  font-style: normal;
  font-size: var(--p-fs-dense);
}

/* 格式格的中性胶囊：不给语义色（琥珀/红绿在本仓都代表状态，格式是事实）。 */
.admin-files-format-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px var(--p-space-2);
  border-radius: 999px;
  color: var(--text-2);
  background: color-mix(in srgb, var(--text-2) 10%, transparent);
  font-size: var(--p-fs-dense);
}

/* 大小与时间走等宽数字：一列里 1.20 GB / 940.0 KB 的长度差不再让右缘抖动。 */
.admin-files-num {
  font-variant-numeric: tabular-nums;
}

.table-card {
  border-radius: 8px;
}

.table-card :deep(.el-card__body) {
  padding: 0;
}

.admin-files-pagination {
  display: flex;
  justify-content: flex-end;
  padding: var(--p-space-2) var(--p-space-3);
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

/* 本仓装的 element-plus 2.14.0：select 触发区是 .el-select__wrapper（理由同 AuditLogPage）。 */
:deep(.el-select__wrapper) {
  background-color: var(--bg);
  border-radius: 8px;
  box-shadow: 0 0 0 1px var(--border-2) inset;
}
</style>
