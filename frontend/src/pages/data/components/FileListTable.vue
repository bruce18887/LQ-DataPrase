<template>
  <div class="file-list-table">
    <el-table
      ref="tableRef"
      :data="files"
      :row-key="(row: any) => row.id"
      stripe
      :max-height="tableMaxHeight"
      scrollbar-always-on
      style="width: 100%"
      v-loading="loading"
      :header-cell-style="{ background: 'var(--bg-2)', color: 'var(--text)', fontWeight: '600' }"
      :row-class-name="tableRowClassName"
      :default-sort="{ prop: 'created_at', order: 'descending' }"
      @sort-change="onSortChange"
      @row-click="emit('row-click', $event.id, $event.filename)"
      @selection-change="onSelectionChange"
      @expand-change="onExpandChange"
      :expand-row-keys="expandedRowIds"
      highlight-current-row
    >
      <el-table-column type="expand">
        <template #default="{ row }">
          <FileRowDetail :row="row" @remove-tag="removeTag" />
          <div v-if="row.managed_tags && row.managed_tags.length" class="managed-detail-row">
            <span class="detail-label">系统标签</span>
            <FileTagsCell :row="row" :show-manual="false" :show-close="false" />
          </div>
        </template>
      </el-table-column>
      <el-table-column type="selection" width="44" align="center" reserve-selection />
      <el-table-column prop="id" label="ID" min-width="64" align="center" sortable="custom">
        <template #default="{ row }">
          <span class="id-badge">#{{ row.id }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="filename" label="文件名" min-width="230" sortable="custom">
        <template #header>
          <span class="header-with-filter">
            文件名
            <ColumnHeaderFilter v-model="filters.filename" mode="input" label="文件名" testid="filename" />
          </span>
        </template>
        <template #default="{ row }">
          <div class="filename-cell">
            <span v-if="row.status !== 'ready'" class="file-error" title="解析失败或未就绪">
              <el-icon :size="13"><WarningFilled /></el-icon>
            </span>
            <span class="file-icon" aria-hidden="true"><el-icon><Document /></el-icon></span>
            <span
              class="file-name"
              :class="{ 'file-name-wrap': wrapFilename }"
              :title="fileNameTitle(row)"
            >{{ fileNameText(row) }}</span>
            <el-tooltip
              v-if="row.row_count_mismatch"
              :content="rowCountTip(row)"
              placement="top"
            >
              <el-icon
                class="row-count-warning"
                :size="13"
                data-testid="row-count-warning"
              ><WarningFilled /></el-icon>
            </el-tooltip>
            <el-tag
              v-if="row.is_hidden"
              size="small"
              type="info"
              effect="plain"
              class="hidden-badge"
            >已隐藏</el-tag>
          </div>
        </template>
      </el-table-column>
      <el-table-column prop="product_code" label="产品" min-width="110">
        <template #header>
          <span class="header-with-filter">
            产品
            <ColumnHeaderFilter v-model="filters.productCode" mode="select" :options="productCodes" label="产品" testid="product" />
          </span>
        </template>
        <template #default="{ row }">
          <el-tag v-if="row.product_code" size="small" type="info" effect="plain">
            {{ row.product_code }}
          </el-tag>
          <span v-else class="empty-text">—</span>
        </template>
      </el-table-column>
      <el-table-column prop="format_type" label="格式" min-width="92">
        <template #header>
          <span class="header-with-filter">
            格式
            <ColumnHeaderFilter v-model="filters.formatType" mode="select" :options="formatTypes" label="格式" testid="format" />
          </span>
        </template>
      </el-table-column>
      <el-table-column prop="stage" label="阶段" min-width="80">
        <template #default="{ row }">
          <el-tag v-if="row.stage" size="small" type="primary" effect="plain">{{ row.stage }}</el-tag>
          <span v-else class="empty-text">—</span>
        </template>
      </el-table-column>
      <el-table-column prop="program_name" label="测试程序" min-width="150">
        <template #header>
          <span class="header-with-filter">
            测试程序
            <ColumnHeaderFilter v-model="filters.program" mode="input" label="测试程序" testid="program" />
          </span>
        </template>
        <template #default="{ row }">
          <span class="program-name-cell" :title="row.program_name">{{ row.program_name || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="标签" min-width="200" class-name="tag-cell">
        <template #header>
          <span class="header-with-filter">
            标签
            <ColumnHeaderFilter v-model="filters.tag" mode="select" :options="allTags" label="标签" testid="tag" />
          </span>
        </template>
        <template #default="{ row }">
          <div class="tag-cell-inner">
            <FileTagsCell :row="row" @remove-manual="removeTag" />
            <div v-if="editingId === row.id" class="tag-input-wrapper">
              <input
                :ref="tagInputRef"
                :value="newTagValue"
                type="text"
                class="tag-native-input"
                placeholder="新标签+回车"
                maxlength="50"
                @input="onTagInput"
                @keydown="onTagKeydown($event, row)"
                @blur="scheduleBlurCommit(row)"
              />
              <div v-if="showTagSuggestions && tagSuggestions.length > 0" class="tag-suggestions">
                <div
                  v-for="(s, i) in tagSuggestions"
                  :key="s"
                  class="tag-suggestion-item"
                  :class="{ 'is-active': i === selectedSuggestionIdx }"
                  @mousedown.prevent="selectSuggestion(s)"
                >
                  {{ s }}
                </div>
              </div>
            </div>
            <el-button
              v-else
              size="small"
              type="primary"
              plain
              class="add-tag-btn"
              @click.stop="startAddTag(row)"
            >
              <el-icon><Plus /></el-icon>
            </el-button>
          </div>
        </template>
      </el-table-column>
      <el-table-column prop="created_at" label="上传时间" min-width="150" sortable="custom">
        <template #default="{ row }">
          <span class="time-text">{{ formatTime(row.created_at) }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="data_date" label="测试日期" min-width="110">
        <template #default="{ row }">
          <span class="time-text" :title="row.data_date ? `从文件名解析：${row.filename}` : ''">
            {{ row.data_date || '—' }}
          </span>
        </template>
      </el-table-column>
      <el-table-column prop="file_size" label="大小" min-width="90" align="right" sortable="custom">
        <template #default="{ row }">
          <span class="size-badge">{{ formatSize(row.file_size) }}</span>
        </template>
      </el-table-column>
      <!-- 纯图标（2026-11-29；B4 起五颗）：5 颗 24px 圆钮 + 4 份 2px 间距 = 128px，
           扣掉单元格左右各 12px 内边距后取 166；文字按钮时这条列宽是 240
           （「取消隐藏」四字会换行） -->
      <el-table-column label="操作" width="166" align="center" fixed="right">
        <template #default="{ row }">
          <FileRowActions
            :hidden="!!row.is_hidden"
            :can-analyze="row.status === 'ready' && !row.is_hidden"
            @view="emit('view-file', row.id, row.filename)"
            @edit-info="openInfoEdit(row)"
            @analyze="emit('analyze-file', row.id, row.filename)"
            @toggle-hidden="emit('toggle-hidden', row)"
            @delete="emit('delete-file', row)"
          />
        </template>
      </el-table-column>
    </el-table>

    <!-- 编辑信息弹窗的宿主是表格自己（B4）：行操作只发 `edit-info`，
         保存成功再由本层 `file-updated` 交给 `FileListTab` 刷新列表与产品下拉。 -->
    <EditFileInfoDialog
      v-model:visible="infoEditVisible"
      :file="editRow"
      @saved="emit('file-updated')"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, toRef, onMounted } from 'vue'
import { Plus, WarningFilled, Document } from '@element-plus/icons-vue'
import type { ElTable } from 'element-plus'
import { truncateMiddle, formatSize, formatTime } from '../../../utils/format'
import { getFilenameWrap } from '../../../utils/filenameWrap'
import { fileDisplayName } from '../../../utils/fileName'
import { useTagEditing } from '../composables/useTagEditing'
import FileRowDetail from './FileRowDetail.vue'
import FileTagsCell from './FileTagsCell.vue'
import ColumnHeaderFilter from './ColumnHeaderFilter.vue'
import FileRowActions from './FileRowActions.vue'
import EditFileInfoDialog from './EditFileInfoDialog.vue'

/**
 * 表头筛选状态由父组件持有（服务端筛选参数），此处 v-model 直接读写
 * 传入 reactive 对象的嵌套字段（不替换 prop 本身）。
 */
export interface FileFilters {
  filename: string
  productCode: string
  formatType: string
  program: string
  tag: string
}

const props = defineProps<{
  files: any[]
  loading: boolean
  filters: FileFilters
  productCodes: string[]
  formatTypes: string[]
  allTags: string[]
}>()

const emit = defineEmits<{
  'view-file': [id: number, filename: string]
  'analyze-file': [id: number, filename: string]
  'row-click': [id: number, filename: string]
  'delete-file': [row: any]
  'toggle-hidden': [row: any]
  'file-updated': []
  'sort-change': [payload: { prop: string; order: 'ascending' | 'descending' | null }]
  'selection-change': [ids: number[]]
  'tags-changed': []
}>()

const {
  editingId, newTagValue, tagInputRef,
  tagSuggestions, showTagSuggestions, selectedSuggestionIdx,
  startAddTag, scheduleBlurCommit, removeTag,
  onTagInput, selectSuggestion, onTagKeydown,
} = useTagEditing(toRef(props, 'files'), () => emit('tags-changed'))

const tableRef = ref<InstanceType<typeof ElTable>>()

/**
 * 表头常驻：el-table 只有设了 height/max-height 才会把表头与表体拆成两个滚动容器。
 * 不设时表头只是普通行，页面一滚就被吸顶页签条盖住（125% 缩放下用户实测）。
 * 320 = 顶栏 56 + content-area 上下 padding 40 + 页签 45 + tab-content 上 padding 20
 *     + 工具栏 32+16 + 分页 28+16 + 页面底部 24 + 表格边框 2（共 279）
 *     + 表头筛选提示行约 32（出现时 page 不溢出，表头才不会被顶走）+ 余量 9。
 * 表体在表格内部滚动，分页与工具栏常驻；窗口再矮也只是表体变短。
 * 上传区展开时页面仍会整体滚动（它插在表格上方），这是可接受的：该状态是瞬时的。
 */
const tableMaxHeight = 'calc(100vh - 320px)'

// ── 文件名显示（系统设置 filename_wrap，默认开启；设置页开关，本地无持久化） ──
const wrapFilename = ref(true)
onMounted(async () => {
  wrapFilename.value = await getFilenameWrap()
})

// Expand row state
const expandedRowIds = ref<number[]>([])
function onExpandChange(_row: any, expanded: any[]) {
  expandedRowIds.value = expanded.map((r: any) => r.id)
}

function onSortChange({ prop, order }: { prop: string; order: 'ascending' | 'descending' | null }) {
  emit('sort-change', { prop, order })
}

function onSelectionChange(rows: any[]) {
  emit('selection-change', rows.map((r) => r.id))
}

function tableRowClassName({ row, rowIndex }: { row: any; rowIndex: number }) {
  const parity = rowIndex % 2 === 0 ? 'row-even' : 'row-odd'
  return row.is_hidden ? `${parity} row-hidden` : parity
}

/** 行数校验提示：表头声明的 Total 与解析出的实际行数并列（缺失用 —）。 */
function rowCountTip(row: any) {
  return `表头 Total=${row.declared_row_count ?? '—'} / 实际行数=${row.row_count ?? '—'}`
}

// ── 文件名列（B4）：显示名优先，原名只在「没改名」时出现 ──
/** 单元格文字：显示名 trim 后非空就用它，否则原名（口径在 `utils/fileName.ts`） */
function fileNameText(row: any) {
  const name = fileDisplayName(row)
  return wrapFilename.value ? name : truncateMiddle(name, 40)
}

/**
 * 悬停提示：改过名时一并给出原名。列表里没有别的地方能看到磁盘真名，
 * 而「显示名只改展示、不改磁盘文件名」正是这一列的语义边界。
 */
function fileNameTitle(row: any) {
  const name = fileDisplayName(row)
  return name === row.filename ? row.filename : `${name}（原名：${row.filename}）`
}

// ── 编辑信息弹窗（B4）：宿主在本组件，保存成功只往上报 `file-updated` ──
const editRow = ref<any>(null)
const infoEditVisible = ref(false)

function openInfoEdit(row: any) {
  editRow.value = row
  infoEditVisible.value = true
}

defineExpose({ clearSelection: () => tableRef.value?.clearSelection() })
</script>

<style scoped>
.empty-text {
  color: var(--text-3);
}

/* ============================
   表头筛选
   ============================ */
.header-with-filter {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  white-space: nowrap;
}

/* ============================
   文件名（换行/截断 + 错误标记）
   ============================ */
.filename-cell {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}

.file-icon {
  font-size: var(--p-fs-lead);
  flex-shrink: 0;
}

.file-error {
  /* --color-danger 全项目未定义（只有 --error），声明整条失效 →
     解析失败图标失去红色警示，双主题下都继承父色。 */
  color: var(--error);
  display: inline-flex;
  flex-shrink: 0;
}

/* 行数与表头 Total 不一致：警告色走语义 token（dark/light 各带取值），
   放在文件名旁、不占操作列。 */
.row-count-warning {
  color: var(--warn);
  display: inline-flex;
  flex-shrink: 0;
  cursor: help;
}

.file-name {
  font-size: var(--p-fs-small);
  font-weight: 500;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-name-wrap {
  white-space: normal;
  word-break: break-all;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hidden-badge {
  flex-shrink: 0;
}

/* ============================
   Tag Cell
   ============================ */
.tag-cell-inner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-height: 28px;
  max-height: 80px;
  overflow-y: auto;
}

.managed-detail-row {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  min-height: 20px;
}

.managed-detail-row .detail-label {
  flex-shrink: 0;
  width: 96px;
  padding-top: 1px;
  color: var(--text-3);
  font-size: var(--p-fs-dense);
}

.tag-cell-inner :deep(.file-tags-cell) {
  flex: 1;
}

.file-tag {
  margin: 0;
}

.add-tag-btn {
  font-size: var(--p-fs-dense);
  padding: 2px 8px;
  height: 24px;
}

.tag-native-input {
  width: 140px;
  height: 24px;
  padding: 0 8px;
  font-size: var(--p-fs-dense);
  background: var(--bg-2);
  color: var(--text);
  border: 1px solid var(--brand);
  border-radius: 4px;
  outline: none;
  box-sizing: border-box;
}

.tag-native-input::placeholder {
  color: var(--text-3);
}

.tag-input-wrapper {
  position: relative;
  display: inline-block;
}

.tag-suggestions {
  position: absolute;
  bottom: 100%;
  left: 0;
  min-width: 180px;
  max-height: 200px;
  overflow-y: auto;
  background: var(--bg);
  border: 1px solid var(--border-2);
  border-radius: 6px;
  box-shadow: 0 -4px 12px rgba(0, 0, 0, 0.15);
  z-index: 100;
  margin-bottom: 4px;
}

.tag-suggestion-item {
  padding: 6px 12px;
  font-size: var(--p-fs-dense);
  color: var(--text);
  cursor: pointer;
  transition: background 0.15s;
}

.tag-suggestion-item:hover,
.tag-suggestion-item.is-active {
  background: var(--bg-2);
  color: var(--brand);
}

:root[data-theme="night"] .tag-suggestions {
  background: var(--bg-2);
  border-color: rgba(255, 255, 255, 0.1);
  box-shadow: 0 -4px 12px rgba(0, 0, 0, 0.4);
}

/* ============================
   Table Styling（列压缩优化：min-width 下限 + 横向滚动条常显）
   ============================ */

/* 行底必须不透明：EP 的 fixed 列是 sticky 单元格 + `background: inherit`，
   继承的就是 tr 的底色。透明/半透明的行底会让横向滚到操作列下面的
   「上传时间 / 测试日期 / 大小」文字从按钮缝隙里透出来（125% 缩放必现，
   判据 e2e/data/file-list-layout.spec.ts）。light 行底就是 --bg；
   night 的表底被全局主题钉为 --bg-2(#16213e)，所以两档取色不同。
   `--file-op-bg-current` 是 highlight-current-row 当前行在操作列上的不透明等价色
   （EP 默认取 `--el-color-primary-light-9`，是半透明的，sticky 单元格会透底）。 */
.file-list-table {
  --file-row-bg: var(--bg);
  --file-op-bg-current: color-mix(in srgb, var(--brand) 12%, var(--bg));
}

:root[data-theme="night"] .file-list-table {
  --file-row-bg: var(--bg-2);
  --file-op-bg-current: color-mix(in srgb, var(--brand) 12%, var(--bg-2));
}

:deep(.el-table) {
  --el-table-border-color: var(--border);
  --el-table-bg-color: transparent;
  --el-table-tr-bg-color: transparent;
  --el-table-header-bg-color: var(--bg-2);
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--border);
}

:deep(.el-table .el-scrollbar__bar.is-horizontal) {
  opacity: 1;
}

:deep(.el-table th.el-table__cell) {
  font-size: var(--p-fs-dense);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

:deep(.el-table .row-even) {
  --el-table-tr-bg-color: var(--file-row-bg);
}

:deep(.el-table .row-odd) {
  --el-table-tr-bg-color: var(--bg-2);
}

/* 当前行（highlight-current-row）的 fixed 操作列：EP 的当前行底色是半透明的
   `--el-color-primary-light-9`，sticky 单元格上会重演透底；补不透明等价色。 */
:deep(.el-table__body tr.current-row > td.el-table-fixed-column--right) {
  background-color: var(--file-op-bg-current) !important;
}

:deep(.el-table .el-table__row) {
  cursor: pointer;
  transition: background 0.15s ease;
}

:deep(.el-table .el-table__row:hover > td) {
  background: var(--bg-2) !important;
}

.id-badge {
  font-size: var(--p-fs-micro);
  font-weight: 600;
  color: var(--text-3);
  font-family: var(--font-mono);
}

.program-name-cell {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.time-text {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  font-family: var(--font-mono);
}

.size-badge {
  font-size: var(--p-fs-dense);
  font-weight: 600;
  color: var(--info);
  font-family: var(--font-mono);
}

/* 隐藏行置灰：只用 token，light/night 一致 */
:deep(.row-hidden) .file-name,
:deep(.row-hidden) .program-name-cell,
:deep(.row-hidden) .time-text,
:deep(.row-hidden) .size-badge {
  color: var(--text-2);
}
</style>
