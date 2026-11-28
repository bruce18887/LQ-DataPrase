<template>
  <div class="combination-data-tab" data-testid="combination-upload">
    <CombinationStatBand :stats="stats" />

    <div class="combination-page-toolbar">
      <span class="combination-page-toolbar__hint">组合文件与来源批次目录</span>
      <div class="combination-page-toolbar__actions">
        <el-button type="primary" data-testid="combination-create" @click="openCreate">
          新建普通组合
        </el-button>
        <el-button
          :disabled="ungroupedFiles.length === 0"
          data-testid="combination-existing"
          @click="openExistingAssignment"
        >存量归组（{{ ungroupedFiles.length }}）</el-button>
      </div>
    </div>

    <section class="combination-workspace" data-testid="combination-workspace">
      <CombinationManagePanel
        :combinations="combinations"
        :active-id="activeId"
        @select="activeId = $event"
      />

      <CombinationToolbar
        :active-combination="activeCombination"
        :total="total"
        :is-batch-active="isBatchActive"
        @rename="openRename"
        @delete="removeActiveCombination"
        @open-report="openReport"
      />
    </section>

    <section v-if="activeId !== null" class="combination-files-panel" aria-label="组合文件">
      <header v-if="activeCombination?.kind === 'batch'" class="combination-files-panel__header">
        <strong>{{ activeCombination?.name }}</strong>
        <span>{{ total }} 个文件</span>
      </header>
      <CombinationFileGroups
        :files="visibleFiles"
        :combination-name="activeCombination?.name ?? null"
        :combination-kind="activeCombination?.kind ?? null"
        :combination-id="activeId"
        :active-file-id="activeFileId"
        :show-remove-button="!isBatchActive"
        @file-selected="emit('file-selected', $event)"
        @remove-combination="unassignFile"
      />
    </section>

    <BatchDirectorySection
      ref="batchDirectoryRef"
      :active-file-id="activeFileId"
      @file-selected="emit('file-selected', $event)"
      @import-success="loadAll"
      @combination-created="addCreatedCombination"
    />

    <CombinationEditDialog
      v-model:visible="dialogVisible"
      :mode="dialogMode"
      :initial-name="activeCombination?.name"
      @submit="saveCombination"
    />

    <ExistingAssignmentDialog
      v-model:visible="importDialogVisible"
      :files="ungroupedFiles"
      :combinations="labCombinations"
      @submit="assignExistingFiles"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onMounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { combinationsApi } from '../../../../api/combinations'
import { datafilesApi } from '../../../../api/datafiles'
import { useFilesStore } from '../../../../stores/files'
import type { DataCombination, DataFile } from '../../../../types'
import { filterLabCombinations, isBatchCombination } from '../../../../utils/combinationKind'
import CombinationToolbar from './CombinationToolbar.vue'
import CombinationStatBand from './CombinationStatBand.vue'
import { summarizeCombinations } from './combinationStats'
import CombinationEditDialog from './CombinationEditDialog.vue'
import CombinationFileGroups from './CombinationFileGroups.vue'
import CombinationManagePanel from './CombinationManagePanel.vue'
import BatchDirectorySection from './BatchDirectorySection.vue'
import ExistingAssignmentDialog from './ExistingAssignmentDialog.vue'

const props = withDefaults(defineProps<{
  activeFileId?: number
  active?: boolean
  combinationToOpen?: number | null
}>(), {
  active: true,
})

const emit = defineEmits<{
  'file-selected': [id: number]
  'total-change': [total: number]
  'open-report': [payload: {
    kind: 'gage' | 'buyoff'
    combinationId: number | null
    combinationName: string | null
    fileIds: number[]
  }]
  opened: []
}>()

const filesStore = useFilesStore()
const combinations = ref<DataCombination[]>([])
const files = ref<DataFile[]>([])
const activeId = ref<number | null>(null)
const batchDirectoryRef = ref<InstanceType<typeof BatchDirectorySection> | null>(null)
const dialogMode = ref<'create' | 'rename'>('create')
const dialogVisible = ref(false)
const saving = ref(false)
const importDialogVisible = ref(false)
const assigningExisting = ref(false)
let loadSeq = 0

const activeCombination = computed(() =>
  combinations.value.find((combination) => combination.id === activeId.value) ?? null,
)
const labCombinations = computed(() =>
  filterLabCombinations(combinations.value),
)
const isBatchActive = computed(() =>
  isBatchCombination(activeCombination.value),
)
const ungroupedFiles = computed(() => files.value.filter(
  (file) => file.combination_id == null && file.file_type === 'single',
))
// 组合页不再有「未分组」伪范围：未选中组合时当前范围就是空的（未分组文件在文件列表查看）。
const visibleFiles = computed(() => activeId.value == null
  ? []
  : files.value.filter((file) => file.combination_id === activeId.value))
const total = computed(() => visibleFiles.value.length)
// 统计口径是页面级全量 files（含隐藏、已分页拉全），不能用 visibleFiles：
// 否则「未分组单文件」恒 0，且「组合内文件」与存量归组的候选数对不上。
const stats = computed(() => summarizeCombinations(combinations.value, files.value))

watch(total, (value) => emit('total-change', value), { immediate: true })
watch(() => props.combinationToOpen, (combinationId) => {
  if (combinationId == null) return
  activeId.value = combinationId
  emit('opened')
})
watch(() => props.active, (active) => {
  if (active) loadAll()
})

async function loadAll() {
  const my = ++loadSeq
  try {
    const [comboResp, fileResp] = await Promise.all([
      combinationsApi.list(),
      datafilesApi.listFiles({ page: 1, page_size: 100, include_hidden: 1, ordering: 'id' }),
    ])
    if (my !== loadSeq) return
    combinations.value = Array.isArray(comboResp.data) ? comboResp.data : []
    const firstBody = fileResp.data as DataFile[] | { results?: DataFile[]; next?: string | null }
    const loaded = Array.isArray(firstBody) ? [...firstBody] : [...(firstBody.results ?? [])]
    let next = Array.isArray(firstBody) ? null : (firstBody.next ?? null)
    while (next) {
      const response = await datafilesApi.listFiles({
        page: Number(new URL(next, window.location.origin).searchParams.get('page')) || undefined,
        page_size: 100, include_hidden: 1, ordering: 'id',
      })
      if (my !== loadSeq) return
      const body = response.data as { results?: DataFile[]; next?: string | null }
      loaded.push(...(body.results ?? []))
      next = body.next ?? null
    }
    files.value = loaded
    if (activeId.value != null && !combinations.value.some((item) => item.id === activeId.value)) {
      activeId.value = null
    }
  } catch {
    // 请求失败由 axios 统一管线提示；保留上一次成功数据，避免页面闪空。
  }
}

function openReport(kind: 'gage' | 'buyoff') {
  emit('open-report', {
    kind,
    combinationId: activeId.value,
    combinationName: activeCombination.value?.name ?? null,
    fileIds: visibleFiles.value.map(file => file.id),
  })
}

function addCreatedCombination(combination: DataCombination) {
  if (!combinations.value.some(item => item.id === combination.id)) {
    combinations.value = [...combinations.value, combination]
  }
}

function openCreate() {
  dialogMode.value = 'create'
  dialogVisible.value = true
}

function openRename() {
  if (!activeCombination.value) return
  dialogMode.value = 'rename'
  dialogVisible.value = true
}

async function saveCombination(name: string) {
  if (saving.value || !name) return
  saving.value = true
  try {
    if (dialogMode.value === 'create') {
      const { data } = await combinationsApi.create({ name })
      activeId.value = data.id
    } else if (activeCombination.value) {
      await combinationsApi.update(activeCombination.value.id, { name })
    }
    dialogVisible.value = false
    await loadAll()
  } catch {
    // 创建/重命名错误由 API 统一管线处理，对话框保留供用户修正。
  } finally {
    saving.value = false
  }
}

async function removeActiveCombination() {
  const current = activeCombination.value
  if (!current) return
  const message = isBatchCombination(current)
    ? `确定删除批次组合“${current.name}”吗？批次文件会保留在批次目录中，不再属于任何组合。`
    : `确定删除组合“${current.name}”吗？文件会保留并转为未分组文件。`
  try {
    await ElMessageBox.confirm(
      message,
      '删除组合',
      {
        confirmButtonText: '确认删除组合',
        cancelButtonText: '取消',
        type: 'warning',
      },
    )
    await combinationsApi.remove(current.id)
    activeId.value = null
    await loadAll()
    await batchDirectoryRef.value?.loadDirs()
    filesStore.notifyFilesChanged()
  } catch {
    // 取消删除与 API 错误分别由 MessageBox / axios 统一处理。
  }
}

async function openExistingAssignment() {
  if (ungroupedFiles.value.length === 0) return
  await loadAll()
  if (ungroupedFiles.value.length > 0) importDialogVisible.value = true
}

async function assignExistingFiles(payload: {
  fileIds: number[]
  combinationId: number
}) {
  if (assigningExisting.value || payload.fileIds.length === 0) return
  assigningExisting.value = true
  try {
    await datafilesApi.assignCombination({
      fileIds: payload.fileIds,
      combinationId: payload.combinationId,
    })
    importDialogVisible.value = false
    ElMessage.success(`已将 ${payload.fileIds.length} 个未分组单文件加入组合`)
    await loadAll()
    filesStore.notifyFilesChanged()
  } catch {
    // 请求失败由 axios 统一管线提示；保留弹窗与选择，便于用户重试。
  } finally {
    assigningExisting.value = false
  }
}

async function unassignFile(row: DataFile) {
  if (isBatchActive.value) return
  if (activeId.value == null) return
  try {
    await datafilesApi.assignCombination({
      fileIds: [row.id],
      combinationId: null,
    })
    await loadAll()
    filesStore.notifyFilesChanged()
  } catch {
    // 请求失败由 axios 统一管线提示；保留当前组合与文件列表。
  }
}

onMounted(loadAll)
onActivated(loadAll)
</script>

<style scoped>
.combination-data-tab {
  min-width: 0;
}

/* 统计带自身没有外边距，与工作台之间只保留这一份间距（勿在统计带上再加）。 */
.combination-page-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-space-3);
  margin: var(--p-space-4) 0;
  padding: var(--p-space-2) var(--p-space-3);
  background: var(--bg-3);
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-md);
}

.combination-page-toolbar__hint {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.combination-page-toolbar__actions {
  display: flex;
  gap: var(--p-space-2);
  margin-left: auto;
}

.combination-workspace {
  display: grid;
  grid-template-columns: minmax(360px, 0.95fr) minmax(0, 1.05fr);
  gap: var(--p-space-4);
  align-items: stretch;
}

.combination-files-panel {
  min-width: 0;
  margin-top: var(--p-space-4);
}

.combination-files-panel__header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--p-space-3);
  padding: var(--p-space-2) var(--p-space-3);
  margin-bottom: var(--p-space-2);
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
  border: 1px solid var(--border);
  border-radius: var(--p-radius-md);
}

.combination-files-panel__header strong {
  min-width: 0;
  color: var(--text);
  font-size: var(--p-fs-base);
  font-weight: var(--p-fw-bold);
  overflow-wrap: anywhere;
}

.combination-files-panel__header span {
  flex-shrink: 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 1180px) {
  .combination-workspace {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
