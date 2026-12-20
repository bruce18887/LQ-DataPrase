<template>
  <div class="batch-data-tab">
    <!-- 汇总 + 批次搜索：与文件列表同一形态的平铺工具栏 -->
    <div v-if="batchDirs.length > 0" class="batch-source-toolbar">
      <div class="batch-toolbar-left">
        <span class="section-title">
          <el-icon aria-hidden="true"><Folder /></el-icon> 来源批次目录（ZIP / SFTP）
        </span>
        <BatchSummaryBar
          :batch-count="batchGroups.length"
          :file-count="totalFileCount"
          :total-size="totalByteSize"
          :pending-dirs="unregisteredDirs.length"
          @refresh="loadBatchDirs"
        />
      </div>
      <div class="batch-search-bar">
        <el-input
          v-model="batchSearch"
          placeholder="按批次名称过滤…"
          clearable
          :data-testid="'batch-search'"
        >
          <template #prefix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>
        <span v-if="batchSearch" class="batch-search-hint">
          匹配 {{ filteredUnregisteredDirs.length + filteredBatchGroups.length }} 条
        </span>
      </div>
    </div>

    <!-- Unregistered batch directories (from SFTP downloads) -->
    <template v-if="filteredUnregisteredDirs.length > 0">
      <div class="section-label-row">
        <span class="section-label"><el-icon aria-hidden="true"><Folder /></el-icon> SFTP 下载目录（未导入）</span>
        <span class="section-count">{{ filteredUnregisteredDirs.length }} 个目录</span>
      </div>
      <UnregisteredDirCard
        v-for="dir in filteredUnregisteredDirs"
        :key="dir.name"
        :dir="dir"
        :importing="importingDir === dir.name"
        @import="importDir"
        @delete="deleteDir"
      />
    </template>

    <!-- Batch files grouped (registered) -->
    <template v-if="filteredBatchGroups.length > 0">
      <div class="section-label-row">
        <span class="section-label"><el-icon aria-hidden="true"><Box /></el-icon> 已导入批次</span>
        <el-button
          size="small"
          text
          class="batch-toggle-all"
          :data-testid="'batch-toggle-all'"
          @click="toggleAllBatches"
        >
          <el-icon aria-hidden="true"><component :is="allBatchesExpanded ? ArrowUp : ArrowDown" /></el-icon><span>{{ allBatchesExpanded ? '全部折叠' : '全部展开' }}</span>
        </el-button>
      </div>
      <div
        v-for="group in filteredBatchGroups"
        :key="group.name"
        class="batch-group"
        :data-testid="`batch-group-${group.name}`"
      >
        <div
          class="batch-header batch-header-clickable"
          role="button"
          tabindex="0"
          :aria-expanded="isBatchExpanded(group.name)"
          :data-testid="`batch-header-${group.name}`"
          @click="toggleBatch(group.name)"
          @keydown.enter.prevent="toggleBatch(group.name)"
          @keydown.space.prevent="toggleBatch(group.name)"
        >
          <div class="batch-header-main">
            <el-icon class="batch-chevron" :class="{ 'batch-chevron-open': isBatchExpanded(group.name) }">
              <ArrowRight />
            </el-icon>
            <span class="batch-name"><el-icon aria-hidden="true"><Box /></el-icon> {{ group.name }}</span>
            <span class="batch-count">{{ groupFileCount(group) }} 个文件</span>
            <div class="batch-spacer" />
            <el-dropdown
              v-if="group.subBatchNames.length > 0"
              trigger="click"
              @command="(sub: string) => deleteSubBatch(group.name, sub)"
            >
              <el-button size="small" type="danger" link @click.stop>
                删子批次<el-icon><ArrowDown /></el-icon>
              </el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item v-for="sub in group.subBatchNames" :key="sub" :command="sub">
                    {{ sub }}（{{ groupFilesBySub(group, sub).length }} 个文件）
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <el-button size="small" type="danger" link @click.stop="deleteBatch(group)">
              <el-icon aria-hidden="true"><Delete /></el-icon><span>删除批次</span>
            </el-button>
          </div>
          <div class="batch-header-meta">
            <span v-if="group.truncated" class="batch-cap-hint" data-batch-files-cap>
              {{ groupFilesCapHint(group) }}
            </span>
            <span class="batch-combination-status" data-testid="batch-combination-status">
              {{ groupCombinationStatus(group) }}
            </span>
            <span v-if="group.sharedManagedTags.length" class="batch-shared-tags">
              <el-tag
                v-for="tag in group.sharedManagedTags"
                :key="tag"
                size="small"
                type="warning"
                effect="plain"
                class="batch-shared-tag"
                data-testid="managed-tag"
                title="由组合名/批次号自动维护"
              >
                <el-icon class="batch-shared-tag__lock" aria-hidden="true"><Lock /></el-icon>{{ tag }}
              </el-tag>
            </span>
            <span class="batch-size" :title="`总大小 ${formatSize(groupStats(group).totalSize)}`">
              {{ formatSize(groupStats(group).totalSize) }}
            </span>
            <span class="batch-size" :title="`总行数 ${groupStats(group).totalRows}`">
              {{ groupStats(group).totalRows }} 行
            </span>
            <span
              v-for="fmt in groupStats(group).formats"
              :key="fmt"
              class="batch-flag"
            >{{ fmt }}</span>
            <span
              v-for="code in groupStats(group).products"
              :key="code"
              class="batch-flag"
            >{{ code }}</span>
            <span
              v-for="stg in groupStats(group).stages"
              :key="stg"
              class="batch-flag"
            >{{ stg }}</span>
            <span v-if="group.subBatchNames.length > 0" class="batch-flag">
              {{ group.subBatchNames.length }} 个子批次
            </span>
          </div>
        </div>
        <el-collapse-transition>
          <div v-show="isBatchExpanded(group.name)" class="batch-files" :data-testid="`batch-files-${group.name}`">
            <div v-if="selectedIds[group.name]?.length" class="batch-selection-bar">
              <span>已选 {{ selectedIds[group.name].length }} 个文件</span>
              <el-button size="small" type="warning" plain @click="uncombineSelected(group)">
                <el-icon><Upload /></el-icon><span>移出选中的 {{ selectedIds[group.name].length }} 个</span>
              </el-button>
            </div>
            <BatchFilesTable
              :files="group.files"
              :active-file-id="activeFileId"
              :shared-managed-tags="group.sharedManagedTags"
              @file-selected="emit('file-selected', $event)"
              @selection-change="(ids: number[]) => onBatchSelection(group.name, ids)"
              @remove-one="(row: any) => uncombineOne(group, row)"
            />
          </div>
        </el-collapse-transition>
      </div>
    </template>

    <el-empty
      v-if="batchDirs.length === 0"
      :image-size="64"
      description="暂无批次数据 — 上传 ZIP 压缩包，或在文件列表勾选单文件「组合」并选择批次组合"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import { Upload, Delete, Search, ArrowRight, ArrowDown, ArrowUp, Folder, Box, Lock } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { datafilesApi, type BatchDirInfo } from '../../../api/datafiles'
import { useFilesStore } from '../../../stores/files'
import { formatSize } from '../../../utils/format'
import {
  filterBatchGroups, filterDirRows, groupCombinationStatus, groupFileCount, groupFilesBySub,
  groupFilesCapHint, groupStats, pruneExpandedBatches, pruneSelectedIds, sumFileCount,
  sumListedByteSize, toBatchGroups, unregisteredDirsOf, type BatchGroup,
} from '../composables/useBatchGroupStats'
import { useBatchMutations } from '../composables/useBatchMutations'
import { sharedManagedTags } from './combination/combinationGroups'
import BatchFilesTable from './BatchFilesTable.vue'
import BatchSummaryBar from './BatchSummaryBar.vue'
import UnregisteredDirCard from './UnregisteredDirCard.vue'

const props = defineProps<{
  activeFileId?: number
}>()

const emit = defineEmits<{
  'file-selected': [id: number]
  'total-change': [total: number]
  'import-success': []
  /** 批次侧发生了一次真正落地的写（删/移出）：父级组合区要据此重拉快照（F3） */
  'changed': []
}>()

const filesStore = useFilesStore()

const batchDirs = ref<BatchDirInfo[]>([])
const importingDir = ref('')
// 批次搜索（按名称过滤，注册/未注册一起过滤）
const batchSearch = ref('')
// 每个批次的勾选集合：{ batchName: [fileId...] }
const selectedIds = ref<Record<string, number[]>>({})
// 已导入批次默认折叠：单批次可能含 100+ 文件，全部展开会撑高页面。
const expandedBatches = ref<Set<string>>(new Set())

// ── 派生数据（纯函数外移到 composables/useBatchGroupStats.ts）─────────────────

const unregisteredDirs = computed(() => unregisteredDirsOf(batchDirs.value))

const batchGroups = computed<BatchGroup[]>(() => toBatchGroups(batchDirs.value))

const filteredBatchGroups = computed<Array<BatchGroup & { sharedManagedTags: string[] }>>(() =>
  filterBatchGroups(batchGroups, batchSearch.value).map((group) => ({
    ...group,
    sharedManagedTags: sharedManagedTags(group.files),
  })),
)

const filteredUnregisteredDirs = computed(() => filterDirRows(unregisteredDirs.value, batchSearch.value))

const totalFileCount = computed(() => sumFileCount(batchGroups.value))
// 汇总条总大小只统计已导入批次行（file_size 求和），不含未导入目录的
// 磁盘 total_size——否则待导入目录会污染“已导入批次”汇总。
const totalByteSize = computed(() => sumListedByteSize(batchGroups.value))

// ── 展开/折叠 ───────────────────────────────────────────────────────

function isBatchExpanded(name: string) {
  return expandedBatches.value.has(name)
}

function toggleBatch(name: string) {
  const next = new Set(expandedBatches.value)
  if (next.has(name)) {
    next.delete(name)
  } else {
    next.add(name)
  }
  expandedBatches.value = next
}

const allBatchesExpanded = computed(() => {
  if (batchGroups.value.length === 0) return false
  return batchGroups.value.every((g) => expandedBatches.value.has(g.name))
})

function toggleAllBatches() {
  if (allBatchesExpanded.value) {
    expandedBatches.value = new Set()
  } else {
    expandedBatches.value = new Set(batchGroups.value.map((g) => g.name))
  }
}

// ── 数据加载 ────────────────────────────────────────────────────────

async function loadBatchDirs() {
  try {
    const { data } = await datafilesApi.listBatchDirs()
    batchDirs.value = Array.isArray(data) ? data : []
    // tab 角标 = 已导入批次文件总数（与汇总条口径一致；未导入目录另有
    // pending-dirs 警示数，不混入此处）。
    emit('total-change', sumFileCount(batchGroups.value))
    // 清理已不存在的批次（用户可能在别的 tab 删了批次）：展开集只在真的少东西时换引用，
    // 勾选集每次换成新对象（与外移前逐字一致，别「顺手」加相等性短路）。
    const pruned = pruneExpandedBatches(expandedBatches.value, batchGroups.value)
    if (pruned.size !== expandedBatches.value.size) {
      expandedBatches.value = pruned
    }
    selectedIds.value = pruneSelectedIds(selectedIds.value, batchGroups.value)
  } catch {
    batchDirs.value = []
    emit('total-change', 0)
  }
}

// ── 导入目录 ────────────────────────────────────────────────────────

async function importDir(payload: {
  dir: BatchDirInfo
  batchNo?: string
}) {
  importingDir.value = payload.dir.name
  try {
    await datafilesApi.importBatchDir(payload.dir.name, {
      batchNo: payload.batchNo,
    })
    ElMessage.success(`批次 "${payload.dir.name}" 已导入`)
  } catch {
    // 错误 toast 由 axios 拦截器统一弹出
  } finally {
    importingDir.value = ''
    await loadBatchDirs()
    filesStore.notifyFilesChanged()
    emit('import-success')
  }
}

// ── 删除 / 移出（确认框与写流程在 composables/useBatchMutations.ts）────────────

function onBatchSelection(batchName: string, ids: number[]) {
  selectedIds.value = { ...selectedIds.value, [batchName]: ids }
}

const { deleteDir, deleteBatch, deleteSubBatch, uncombineSelected, uncombineOne } = useBatchMutations({
  reload: loadBatchDirs,
  selectionOf: (name) => selectedIds.value[name] ?? [],
  clearSelection: (name) => {
    selectedIds.value = { ...selectedIds.value, [name]: [] }
  },
  onChanged: () => {
    // 全局失效 + 向父级（组合管理区）冒泡：F3 的根因是这里只做了前一半，
    // 于是从内嵌批次目录移出/删掉成员后，上方的组合成员数与文件区还拿着旧快照。
    filesStore.notifyFilesChanged()
    emit('changed')
  },
})

// ── 外部刷新 ────────────────────────────────────────────────────────

watch(() => filesStore.filesVersion, () => {
  loadBatchDirs()
})

onMounted(() => {
  loadBatchDirs()
})

defineExpose({ loadBatchDirs })
</script>

<style scoped>
.batch-data-tab {
  min-width: 0;
}

.batch-source-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-space-2) var(--p-space-3);
  margin-bottom: var(--p-space-4);
}

.batch-toolbar-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-space-2) var(--p-space-3);
  min-width: 0;
}

.section-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
  font-size: var(--p-fs-base);
  font-weight: var(--p-fw-semibold);
  white-space: nowrap;
}

.section-title .el-icon {
  color: var(--text-2);
  font-size: var(--p-fs-base);
}

.batch-search-bar { display: flex; align-items: center; gap: var(--p-space-2); margin-left: auto; }
.batch-search-bar .el-input { width: 220px; }
.batch-search-hint { color: var(--text-2); font-size: var(--p-fs-dense); white-space: nowrap; }

.section-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-3);
  margin-bottom: var(--p-space-2);
}

.section-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-semibold);
}

.section-label .el-icon {
  color: var(--text-2);
  font-size: var(--p-fs-base);
}

.section-count {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.batch-toggle-all {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.batch-toggle-all:hover {
  color: var(--brand);
}

.batch-group {
  margin-bottom: var(--p-space-3);
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  box-shadow: var(--shadow-sm);
}
.batch-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: var(--p-space-2) var(--p-space-3);
}
.batch-header-clickable {
  cursor: pointer;
  user-select: none;
  transition: background-color 0.15s ease;
}
.batch-header-clickable:hover {
  background: color-mix(in srgb, var(--bg-2) 38%, transparent);
}
.batch-header-clickable[aria-expanded='true'] {
  background: color-mix(in srgb, var(--bg-2) 55%, var(--card));
  border-bottom: 1px solid var(--border);
}
.batch-header-clickable:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: -2px;
}

.batch-header-main,
.batch-header-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px var(--p-space-2);
  min-width: 0;
}

.batch-header-meta {
  padding-left: 22px;
}

.batch-chevron {
  flex-shrink: 0;
  color: var(--text-3);
  font-size: var(--p-fs-base);
  transition: transform 0.2s ease, color 0.2s ease;
}

.batch-chevron-open {
  color: var(--brand);
  transform: rotate(90deg);
}

.batch-name {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-semibold);
  overflow-wrap: anywhere;
}

.batch-name .el-icon {
  flex-shrink: 0;
  color: var(--text-2);
  font-size: var(--p-fs-base);
}

.batch-count {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.batch-spacer {
  flex: 1;
}

.batch-combination-status,
.batch-flag {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  color: var(--text-2);
  font-size: var(--p-fs-micro);
  line-height: 1.5;
  white-space: nowrap;
  background: color-mix(in srgb, var(--text-2) 9%, transparent);
  border-radius: var(--p-radius-sm);
}

.batch-shared-tags {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}

.batch-shared-tag {
  max-width: 100%;
  margin: 0;
}

.batch-shared-tag__lock {
  margin-right: 3px;
  font-size: var(--p-fs-micro);
  vertical-align: -1px;
}

.batch-cap-hint {
  color: var(--text-2);
  font-size: var(--p-fs-micro);
}

.batch-size {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-family: var(--font-mono);
  white-space: nowrap;
}

.batch-files { overflow: hidden; padding: 0 var(--p-space-2) var(--p-space-2); }

.batch-selection-bar {
  display: flex;
  align-items: center;
  gap: var(--p-space-2);
  padding: var(--p-space-2);
  margin: var(--p-space-2) 0 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  background: color-mix(in srgb, var(--bg-2) 55%, transparent);
  border: 1px solid var(--border);
  border-radius: var(--p-radius-sm);
}

@media (max-width: 760px) {
  .batch-search-bar {
    width: 100%;
    margin-left: 0;
  }

  .batch-search-bar .el-input {
    flex: 1;
    width: auto;
  }

  .batch-header-meta {
    padding-left: 0;
  }
}
</style>
