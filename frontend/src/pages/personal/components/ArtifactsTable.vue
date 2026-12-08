<template>
  <!-- 产物表：props `userId` 为 null/缺省 = 本人（/personal/artifacts/），
       否则走管理员跨用户只读接口。下载一律走 `downloadArtifact`（axios blob 带
       Authorization）——裸 URL 在新标签页没有请求头，后端 JWT 会回 401。 -->
  <section class="artifacts-table" data-testid="artifacts-table">
    <header class="artifacts-table__head">
      <h3 class="artifacts-table__title">
        产物记录<em>共 {{ total }} 条</em>
      </h3>
      <el-select
        v-model="kind"
        class="artifacts-table__filter"
        data-testid="artifacts-filter"
        @change="onFilterChange"
      >
        <el-option label="全部类型" value="" />
        <el-option
          v-for="(label, code) in ARTIFACT_KIND_LABELS"
          :key="code"
          :label="label"
          :value="code"
        />
      </el-select>
    </header>

    <el-table
      v-loading="loading"
      :data="rows"
      class="artifacts-table__table"
      data-testid="artifacts-table-rows"
      row-key="id"
      scrollbar-always-on
    >
      <template #empty>
        <Empty
          v-if="!loading"
          :description="errored ? '产物列表加载失败，请稍后重试' : '暂无产物'"
        />
      </template>
      <el-table-column label="时间" width="150">
        <template #default="{ row }">
          <span class="artifacts-table__num">{{ formatTime(row.created_at ?? '') || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="类型" width="150">
        <template #default="{ row }">
          <span class="artifacts-table__kind">{{ artifactKindLabel(row.kind) }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="display_name" label="名称" min-width="240" show-overflow-tooltip />
      <el-table-column label="大小" width="110" align="right">
        <template #default="{ row }">
          <!-- formatSize 是既有共享实现（utils/format.ts）：0 与 null 都读作 --，
               产物的「登记大小缺失」正是这个语义。 -->
          <span class="artifacts-table__num">{{ formatSize(row.size_bytes ?? 0) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="来源" min-width="160" show-overflow-tooltip>
        <template #default="{ row }">{{ row.source_label || '—' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="110" align="right">
        <template #default="{ row }">
          <!-- tooltip 包一层 span：禁用态的 el-button 不触发事件，直接包按钮时
               悬停提示不出现（过期产物恰好是最需要这句解释的一行）。 -->
          <el-tooltip
            :disabled="row.downloadable"
            content="文件已过期清理"
            placement="top"
          >
            <span class="artifacts-table__action">
              <el-button
                size="small"
                link
                type="primary"
                :disabled="!row.downloadable"
                :loading="downloadingId === row.id"
                @click="download(row)"
              >
                <el-icon><Download /></el-icon><span>下载</span>
              </el-button>
            </span>
          </el-tooltip>
        </template>
      </el-table-column>
    </el-table>

    <div class="artifacts-table__pager">
      <el-pagination
        background
        layout="total, sizes, prev, pager, next"
        :current-page="page"
        :page-size="pageSize"
        :page-sizes="PAGE_SIZES"
        :total="total"
        @current-change="onPageChange"
        @size-change="onSizeChange"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { onActivated, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Download } from '@element-plus/icons-vue'

import {
  downloadArtifact,
  getAdminUserArtifacts,
  getMyArtifacts,
  type ArtifactRow,
  type ArtifactsQuery,
} from '../../../api/personal'
import Empty from '../../../components/common/Empty.vue'
import { formatSize, formatTime } from '../../../utils/format'
import { ARTIFACT_KIND_LABELS } from '../constants'
import { artifactKindLabel } from '../labels'

const props = withDefaults(defineProps<{ userId?: number | null }>(), {
  userId: null,
})

const PAGE_SIZES = [20, 50, 100]
const DEFAULT_PAGE_SIZE = 20

const kind = ref('')
const page = ref(1)
const pageSize = ref(DEFAULT_PAGE_SIZE)
const rows = ref<ArtifactRow[]>([])
const total = ref(0)
const loading = ref(false)
const errored = ref(false)
const downloadingId = ref<number | null>(null)

/** 请求序号：切页/切用户/切类型只认最后一次响应（后端无取消通道，只能按序号丢弃）。 */
let seq = 0

async function load() {
  const token = ++seq
  loading.value = true
  errored.value = false
  try {
    const params: ArtifactsQuery = { page: page.value, page_size: pageSize.value }
    if (kind.value) params.kind = kind.value
    const resp = props.userId === null
      ? await getMyArtifacts(params)
      : await getAdminUserArtifacts(props.userId, params)
    if (token !== seq) return
    rows.value = resp.results
    total.value = resp.count
  } catch {
    if (token !== seq) return
    errored.value = true
    rows.value = []
    total.value = 0
  } finally {
    if (token === seq) loading.value = false
  }
}

function onFilterChange() {
  page.value = 1
  load()
}

function onPageChange(next: number) {
  page.value = next
  load()
}

function onSizeChange(size: number) {
  pageSize.value = size
  page.value = 1
  load()
}

async function download(row: ArtifactRow) {
  if (!row.downloadable) return
  downloadingId.value = row.id
  try {
    // 失败 toast 由 axios 拦截器统一弹出（同一错误 2 秒内去重）；这里不再补一条。
    const name = await downloadArtifact(row.id, row.display_name)
    ElMessage.success(`已开始下载 ${name}`)
  } catch {
    // 交回拦截器（见上）
  } finally {
    downloadingId.value = null
  }
}

watch(() => props.userId, () => {
  page.value = 1
  load()
})
onMounted(load)

// keep-alive：再次激活补刷新（导出/作业完成后回个人中心要看见新产物）。
let firstActivation = true
onActivated(() => {
  if (firstActivation) {
    firstActivation = false
    return
  }
  load()
})
</script>

<style scoped>
.artifacts-table {
  display: flex;
  flex-direction: column;
  gap: var(--p-space-3);
  padding: var(--p-space-4);
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
}

.artifacts-table__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-3);
}

.artifacts-table__title {
  margin: 0;
  color: var(--text);
  font-size: var(--p-fs-lead);
  font-weight: 600;
}

.artifacts-table__title em {
  margin-left: var(--p-space-1);
  color: var(--text-2);
  font-style: normal;
  font-size: var(--p-fs-dense);
  font-weight: 400;
}

.artifacts-table__filter {
  width: 170px;
}

.artifacts-table__table {
  width: 100%;
}

.artifacts-table__num {
  font-variant-numeric: tabular-nums;
}

/* 类型格的中性胶囊：类型是事实标签，不给语义色（本仓的琥珀/红绿都代表状态）。 */
.artifacts-table__kind {
  display: inline-flex;
  align-items: center;
  padding: 1px var(--p-space-2);
  border-radius: 999px;
  color: var(--text-2);
  background: color-mix(in srgb, var(--text-2) 10%, transparent);
  font-size: var(--p-fs-dense);
}

.artifacts-table__pager {
  display: flex;
  justify-content: flex-end;
  padding: var(--p-space-2) var(--p-space-3) 0;
}
</style>
