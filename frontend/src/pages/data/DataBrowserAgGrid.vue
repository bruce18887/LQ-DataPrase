<template>
  <div>
    <!-- 当前文件横幅（与导出工具 tab 同款）：文件级操作挂在右端，不再单独占一行 -->
    <ActiveFileBanner
      :model-value="props.fileId"
      :files="bannerFiles"
      @update:model-value="emit('update:fileId', $event)"
    >
      <template #actions>
        <el-button type="primary" :loading="loading" @click="reload()">
          <el-icon><Refresh /></el-icon> 加载数据
        </el-button>
        <el-button :loading="exportingExcel" :disabled="!props.fileId" @click="exportExcel">
          <el-icon><Download /></el-icon> 导出标红Excel
        </el-button>
        <!-- 导出改成作业后请求会立刻返回，进度条是用户唯一的「它还在跑」凭据 -->
        <JobProgressChip :percent="excelProgress" :active="exportingExcel" :queue-position="excelQueuePosition" />
        <el-button :loading="exportingCsv" :disabled="!props.fileId" title="下载上传时的原始文件（含表头），不受当前筛选影响" @click="exportCsv">
          <el-icon><Document /></el-icon> 导出原始CSV
        </el-button>
      </template>
    </ActiveFileBanner>

    <!-- 控制栏（DataBrowserToolbar：筛选控件） -->
    <DataBrowserToolbar
      :test-cols="testCols"
      :selected-test-cols="selectedTestCols"
      :passfail="passfail"
      :site-filter="siteFilter"
      :site-options="siteOptions"
      :site-col-disabled="siteColDisabled"
      :autosize-mode="autosizeMode"
      :pinned-cols="pinnedCols"
      :all-cols="allCols"
      :show-header-counts="showHeaderCounts"
      @update:selected-test-cols="selectedTestCols = $event"
      @update:passfail="passfail = $event"
      @update:site-filter="siteFilter = $event"
      @update:autosize-mode="autosizeMode = $event"
      @update:pinned-cols="pinnedCols = $event"
      @update:show-header-counts="showHeaderCounts = $event"
    />

    <!-- 质量概览条（复用 /summary/ 接口，失败静默隐藏） -->
    <DataQualityBar :file-id="fileId" />

    <!-- 数据表格 -->
    <div v-loading="loading">
      <p v-if="dataLoaded || (colCount && blockSize !== settingsPageSize)" style="margin-bottom: 8px; font-size: var(--p-fs-base)">
        <template v-if="dataLoaded">共 <b>{{ rowCount }}</b> 条数据
        <span v-if="failRowCount > 0" style="color: var(--error); margin-left: 12px; font-weight: bold">
          （Fail: {{ failRowCount }} 行<template v-if="siteFilter">，Site {{ siteFilter }} 过滤后</template>）
        </span></template>
        <!-- D3 口径变更必须可见；刻意不嵌进 v-if="dataLoaded"：首块失败/为空时 dataLoaded 为假，而那一刻最需要这句「每页怎么只有这么多行」的解释（class 用双主题各带取值的 .text-secondary，不新增 CSS） -->
        <span
          v-if="colCount && blockSize !== settingsPageSize" class="text-secondary"
          :title="`该文件 ${colCount} 列：每页行数已从 ${settingsPageSize} 降为 ${blockSize} 以控制内存`"
          style="margin-left: 12px; cursor: help"
        >每页 {{ blockSize }} 行</span>
      </p>
      <div class="ag-grid-wrapper" :style="gridWrapperStyle" @contextmenu="onGridContextMenu">
        <el-empty v-if="!fileId" description="请先在上方选择文件" :image-size="80">
          <el-button type="primary" data-testid="browser-goto-files" @click="emit('goto-files')"><el-icon><Right /></el-icon> 去文件列表选择</el-button>
        </el-empty>
        <!-- 服务端分页（Infinite Row Model）：fileId 存在即挂载（不能门控 dataLoaded——否则 datasource 鸡生蛋）；
             空态由 overlayNoRowsTemplate 呈现（筛选后 0 行 / 加载完成无匹配） -->
        <ag-grid-vue
          v-else
          :class="['ag-theme-quartz', isDark ? 'ag-theme-quartz-dark' : '', 'ag-custom-theme']"
          :theme="'legacy'"
          :style="{ height: `${tableHeight}px`, width: '100%', contain: 'layout style' }"
          :columnDefs="columnDefs"
          :rowModelType="'infinite'"
          :datasource="datasource"
          :infiniteInitialRowCount="blockSize"
          :cacheBlockSize="blockSize"
          :maxBlocksInCache="maxBlocks"
          :overlayNoRowsTemplate="'没有匹配的数据'"
          :defaultColDef="defaultColDef"
          :autoSizeStrategy="autoSizeStrategy"
          :rowHeight="30"
          :headerHeight="35"
          :rowBuffer="10"
          :enableCellTextSelection="true"
          :ensureDomOrder="true"
          :suppressFieldDotNotation="true"
          :animateRows="true"
          :rowClassRules="rowClassRules"
          @grid-ready="handleGridReady"
          @sort-changed="clearRowHighlights"
          @filter-changed="clearRowHighlights"
        />
      </div>
    </div>

    <!-- 列直方图对话框（表头右键菜单 → 展示分布图，复用分析页 HistogramChart + StatsSummary） -->
    <HistogramColumnDialog
      :visible="histDialogVisible"
      :file-id="props.fileId"
      :param="analyzeParam"
      :unit="colMeta[analyzeParam]?.unit ?? ''"
      @close="histDialogVisible = false"
    />

    <!-- 表头右键菜单：复制测试项名字 / 展示分布图 -->
    <HeaderContextMenu
      :visible="headerMenuVisible"
      :x="headerMenuX"
      :y="headerMenuY"
      :col-name="headerMenuCol"
      :is-system="headerMenuIsSystem"
      :is-numeric="headerMenuIsNumeric"
      @close="closeHeaderMenu"
      @copy="onHeaderMenuCopy"
      @show-histogram="onHeaderMenuShowHistogram"
    />

    <!-- 固定 Bin 列 fail 单元格右键菜单（定位到该行第一个异常单元格） -->
    <BinCellContextMenu
      :visible="binMenuVisible"
      :x="binMenuX"
      :y="binMenuY"
      :row-index="binMenuRowIndex"
      :bin-value="binMenuBinValue"
      :fail-cols="binMenuFailCols"
      :borderline-cols="binMenuBorderlineCols"
      @close="closeBinMenu"
      @goto-fail="goToFailCell"
    />

    <!-- 行高亮右键菜单（右键序列号单元格打开） -->
    <RowHighlightMenu
      :visible="rowHighlightMenuVisible"
      :x="rowHighlightMenuX"
      :y="rowHighlightMenuY"
      :row-index="rowHighlightMenuRowIndex"
      :serial-value="rowHighlightMenuSerialValue"
      :highlighted="isHighlighted(rowHighlightMenuRowIndex)"
      @close="closeRowHighlightMenu"
      @toggle="onRowHighlightToggle"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { ElMessage } from 'element-plus'
import { AgGridVue } from 'ag-grid-vue3'
import { Refresh, Download, Document, Right } from '@element-plus/icons-vue'
import { datafilesApi } from '../../api/datafiles'
import { useUserSettingsStore } from '../../stores/userSettings'
import { useThemeStore } from '../../stores/theme'
import { useFilesStore } from '../../stores/files'
import type { DataFile } from '../../types'
import ActiveFileBanner from './components/browser/ActiveFileBanner.vue'
import DataBrowserToolbar from './components/browser/DataBrowserToolbar.vue'
import HistogramColumnDialog from './components/browser/HistogramColumnDialog.vue'
import DataQualityBar from './components/browser/DataQualityBar.vue'
import BinCellContextMenu from './components/browser/BinCellContextMenu.vue'
import HeaderContextMenu from './components/browser/HeaderContextMenu.vue'
import RowHighlightMenu from './components/browser/RowHighlightMenu.vue'
import JobProgressChip from '../../components/common/JobProgressChip.vue'
import { useBinCellMenu } from './composables/useBinCellMenu'
import { useBrowserExport } from './composables/useBrowserExport'
import { useGridContextMenus } from './composables/useGridContextMenus'
import { useGridHeight } from './composables/useGridHeight'
import { useHeaderMenu } from './composables/useHeaderMenu'
import { useIrmSizing } from './composables/useIrmSizing'
import { useRowHighlight } from './composables/useRowHighlight'
import { useBrowseMeta } from './composables/useBrowseMeta'
import {
  useSerialGoto, gotoQuery, paramColumnMissing, type GotoTarget,
} from './composables/useSerialGoto'
import { useDeferredPurgeOnDeactivate } from './components/browser/useDeferredPurge'
import {
  buildBrowserAutoSizeStrategy,
  buildBrowserColumnDefs,
  buildBrowserDefaultColDef,
  buildBrowserGridModels,
  buildBrowserRowClassRules,
  resolveDisplayCols,
} from './components/browser/browserColumns'
import { zipBrowserRows } from './components/browser/browserRows'

// Register ag-grid modules (required since v33+)
import { ModuleRegistry, AllCommunityModule, type IDatasource, type GridReadyEvent } from 'ag-grid-community'
// 主题 CSS 跟着真实消费者走，不写在 main.ts：入口一旦 import 它，manualChunks 就把这两个
// CSS 模块归进 ag-grid-vendor，于是登录页也要 modulepreload 1.19MB 的网格 chunk。
import 'ag-grid-community/styles/ag-grid.css'
import 'ag-grid-community/styles/ag-theme-quartz.css'
ModuleRegistry.registerModules([AllCommunityModule])

const props = defineProps<{
  fileId: number | null
  /** 全量文件列表：col_count 与导出文件名反查用；横幅候选见下方 bannerFiles（已排除隐藏） */
  files: DataFile[]
  active?: boolean // v-show 下隐藏实例仍挂载 ⇒ 靠它决定要不要清块缓存（非激活标签释放）
  /** 一次性深链定位目标（/data?…&serial&serialCol&param）：首包带定位参数，消费后 emit goto-consumed */
  gotoTarget?: GotoTarget | null
}>()
const emit = defineEmits<{
  'update:fileId': [number | null]
  'file-missing': []
  'goto-files': []
  'goto-consumed': []
}>()
const themeStore = useThemeStore()
const filesStore = useFilesStore()
const isDark = computed(() => themeStore.currentTheme === 'night')
const bannerFiles = computed(() => props.files.filter((f: any) => !f.is_hidden)) // 横幅候选面：隐藏不进下拉；col_count/导出文件名仍用全量

const passfail = ref('')
const siteFilter = ref('')
const autosizeMode = ref('none')
// 表头 Valid / Fail 计数默认关（宽表普查要扫全表）；切换时清列元信息再重载（applyMeta 首写胜出）。
const showHeaderCounts = ref(false)
// 显示测试列：选中集非空 = 表格仅显示这些测试列（系统列恒显）；空集 = 显示全部
const selectedTestCols = ref<string[]>([])
// 导出的两个状态住在 useBrowserExport 里（Excel=作业、CSV=同步），这里不再各挂一个 ref
const dataLoaded = ref(false)

// 表格高度随视口自适应；顶部带常量历次实测为 320/254/290。
// 口径是「表格下缘恒为 1023px」：顶部带增减一律由表格吸收，页面总高不变 ——
// 常量不动的话，加一行 chrome 就等于把整页推高 36px。
const { tableHeight, gridWrapperStyle } = useGridHeight(290)

onUnmounted(() => {
  if (passfailTimer) clearTimeout(passfailTimer)
  // siteFilterTimer 也必须清：watcher 随组件作用域自动停止，但已排期的 setTimeout 仍会在卸载后触发 reload() → 对已销毁的 grid 发幽灵请求。
  if (siteFilterTimer) clearTimeout(siteFilterTimer)
  markGridDead() // grid 随组件一起销毁：此后任何 purge/滚动都不许再打到它（AG Grid #26）
  serialGoto.cancel() // 在途定位轮询同上：卸载后不许再碰已销毁的 api（与上面两个筛选 timer 同一条规矩）
})

// 非激活就交出块缓存：v-show 的隐藏标签/隐藏 section 仍保持挂载（DataManagement.vue:43,57），千列文件的整叠驻留块常驻就是生产那次 oom 的体积；整页离开给 60s 宽限，快速来回不重拉
useDeferredPurgeOnDeactivate(() => purgeCacheIfAlive()) // 整页离开走这条（MainLayout.vue:12 keep-alive）
watch(() => props.active, (v) => { if (v === false) purgeCacheIfAlive() }) // 标签间切换走这条（立刻清）

// ── 文件级元信息（列/行数/Bin/序列/固定列）统一住 useBrowseMeta（600 行约束的整块搬迁） ──
const {
  loading, allCols, colMeta, numericColumns, siteOptions, binCol, serialCol,
  rowCount, failRowCount, systemCols, pinnedCols, applyMeta, clearMeta,
} = useBrowseMeta()

// 请求竞态防护：快速切换筛选时丢弃过期响应（只丢弃 refs 更新，grid 本身有块版本号守卫）
let loadSeq = 0

// ── 列直方图 + 表头右键菜单（状态与复制/打开逻辑见 composable） ──
const {
  visible: headerMenuVisible,
  x: headerMenuX,
  y: headerMenuY,
  col: headerMenuCol,
  isSystem: headerMenuIsSystem,
  isNumeric: headerMenuIsNumeric,
  histDialogVisible,
  analyzeParam,
  open: openHeaderMenu,
  close: closeHeaderMenu,
  copyName: onHeaderMenuCopy,
  showHistogram: onHeaderMenuShowHistogram,
} = useHeaderMenu({
  numericColumns,
  isSystemCol: (c) => systemCols.value.includes(c),
  closeOtherMenu: () => closeBinMenu(),
})

// 默认隐藏列（系统设置 → 表格设置）：命中列 hide=true，列仍存在，用户可通过
// ag-grid 表头列菜单重新显示；与导出 Excel 的隐藏列共用同一份设置。
// 每页行数顺带套进 IRM 块大小（见 applyBlockSize）。Task 6b：这两个值读 stores/userSettings
// 的缓存，那次 GET 由路由守卫的 ensureChartRenderer() 单飞 ⇒ 本页不再自己发请求。
const defaultHiddenCols = ref<string[]>([])
onMounted(async () => {
  const s = useUserSettingsStore()
  await s.ensure()
  // ensure() 自己吞掉失败并记为已取过（防请求风暴），raw=null 即本处要的静默降级：
  // 隐藏列全部可见、块大小用默认 100。不套 gridAlive/withLiveGrid —— 这段只写组件
  // 自己的 ref，从不碰 grid api（那两个守卫是给 purge/滚动用的，见 useIrmSizing）。
  const hidden = s.raw?.default_hidden_columns
  defaultHiddenCols.value = (Array.isArray(hidden) ? hidden : []).filter((c) => c !== lastGotoParam) // 设置晚到不许把深链已解开的 param 列重新藏回去
  applyBlockSize(s.raw?.page_size)
})

function isSystemCol(name: string): boolean {
  return systemCols.value.includes(name)
}

// 显示列：系统列恒显示且前置；选中测试列非空时仅显示选中测试列（空集 = 全部）
const colSelection = computed(() =>
  resolveDisplayCols(allCols.value, systemCols.value, selectedTestCols.value),
)
const testCols = computed(() => colSelection.value.testCols)
const displayCols = computed(() => colSelection.value.displayCols)

// ── 固定 Bin 列 fail 单元格右键菜单（判定链 + 定位逻辑见 composable） ──
const {
  gridApi,
  visible: binMenuVisible,
  x: binMenuX,
  y: binMenuY,
  rowIndex: binMenuRowIndex,
  binValue: binMenuBinValue,
  failCols: binMenuFailCols,
  borderlineCols: binMenuBorderlineCols,
  onGridReady,
  close: closeBinMenu,
  handleBodyContextMenu,
  goToFailCell,
} = useBinCellMenu({ binCol, displayCols })

// ── 深链定位（spec 2026-11-28 §6.3；滚动/轮询/flash 在 useSerialGoto） ──
// pending 记住「这是给哪个文件的」：换文件后旧目标自然失效，不会把 A 的序列号拿去 B 里定位。
const pendingGoto = ref<{ target: GotoTarget; fileId: number } | null>(null)
let lastGotoParam = '' // 最近一次深链目标列：账号设置晚到会把它重新藏起来（见 onMounted）

/** 目标参数列若被「选中测试列/默认隐藏列」挡住：补进选中集并解除隐藏，等下一 tick 列生成 */
function ensureParamColumn(param: string) {
  if (!param || !allCols.value.includes(param)) return
  lastGotoParam = param
  if (paramColumnMissing(param, displayCols.value)) {
    selectedTestCols.value = [...selectedTestCols.value, param]
  }
  if (defaultHiddenCols.value.includes(param)) {
    defaultHiddenCols.value = defaultHiddenCols.value.filter((c) => c !== param)
  }
}

const serialGoto = useSerialGoto({
  gridApi,
  ensureParamColumn,
  toast: (msg, level) => {
    const o = { message: msg, customClass: 'view-data-goto-toast' }
    if (level === 'success') ElMessage.success(o); else ElMessage.info(o)
  },
})

// 深链定位的轮询由上面的 onUnmounted 统一 cancel；新目标在同一次 run 内部 cancel 旧代次。
// 必须排在下面那条 fileId watcher **之前**：同一次 flush 里两个 prop 都变化时，
// 先记 pending（带新 fileId）再让 fileId watcher 发 reload(false)，只发一次 page=1。
//
// `immediate` 是承重的：深链可能**新建**一个标签（空白页已被别的文件占用、标签数未满），
// 该实例是带着 `gotoTarget` 一起挂载的，非 immediate 的 watcher 在挂载时一次都不跑 ⇒
// pending 永远为空、首包不带定位参数、`goto-consumed` 也不发（query 留在 URL 上）。
// 挂载时 loadSeq 必为 0（本实例还没发过请求），immediate 这一拍只记 pending、不触发重取。
watch(
  () => props.gotoTarget,
  (t) => {
    if (!t || !props.fileId) return
    pendingGoto.value = { target: t, fileId: props.fileId }
    // 标签复用了已加载过的同一文件 ⇒ 没有任何东西会重发 page=1；主动重取一次
    // （loadSeq>0 = 本实例已经发过请求）；否则初始挂载的 getRows 自己会带上定位参数。
    if (loadSeq > 0) reload()
  },
  { immediate: true },
)

const {
  blockSize, settingsPageSize, colCount, maxBlocks, withLiveGrid,
  applyBlockSize, purgeCacheIfAlive, keyedDatasource, markGridAlive, markGridDead,
} = useIrmSizing({
  props,
  gridApi,
  // 列数未知时的驻留兜底：首块 /browse/ 的 headers 数（零新增请求，就是组件已有的 allCols）
  loadedColCount: computed(() => allCols.value.length),
})

function handleGridReady(e: GridReadyEvent) {
  onGridReady(e)
  markGridAlive() // #26 守卫的置位点：只有从这里之后 purge/滚动才允许打这个 api
}

// ── 行高亮：右键序列号单元格 → 菜单 → 高亮/取消 ──
const {
  isHighlighted,
  clear: clearRowHighlights,
  menuVisible: rowHighlightMenuVisible,
  menuX: rowHighlightMenuX,
  menuY: rowHighlightMenuY,
  menuRowIndex: rowHighlightMenuRowIndex,
  menuSerialValue: rowHighlightMenuSerialValue,
  openMenu: openRowHighlightMenu,
  closeMenu: closeRowHighlightMenu,
  toggleMenuRow: toggleRowHighlightMenu,
} = useRowHighlight()

/** 高亮触发列：序列列（可见时）；无序列列/被默认隐藏时没有触发点 */
const highlightTriggerCol = computed(() => {
  const serial = serialCol.value
  if (serial && allCols.value.includes(serial) && !defaultHiddenCols.value.includes(serial)) {
    return serial
  }
  return ''
})

function onRowHighlightToggle() {
  const idx = rowHighlightMenuRowIndex.value
  toggleRowHighlightMenu()
  // rowClassRules 的闭包读 highlightedRows ref；改完必须重绘该行才会重新求值
  const node = gridApi.value?.getDisplayedRowAtIndex(idx)
  if (node) gridApi.value?.redrawRows({ rowNodes: [node] })
}

const { onGridContextMenu } = useGridContextMenus({
  allCols,
  highlightTriggerCol,
  gridApi,
  closeBinMenu,
  closeHeaderMenu,
  closeRowHighlightMenu,
  openHeaderMenu,
  openRowHighlightMenu,
  handleBodyContextMenu,
})

// ── Site 筛选（服务端）：选项来自 page==1 响应的 site_options，过滤走 reload ──
const siteColDisabled = computed(() => {
  if (!allCols.value.length) return true
  return !allCols.value.some((c) => /site/i.test(c) && isSystemCol(c))
})

const columnDefs = computed<any[]>(() =>
  buildBrowserColumnDefs({
    displayCols: displayCols.value,
    colMeta: colMeta.value,
    numericColumns: numericColumns.value,
    defaultHiddenCols: defaultHiddenCols.value,
    pinnedCols: pinnedCols.value,
    highlightTriggerCol: highlightTriggerCol.value,
  }),
)

// 三块自包含选项住在本目录的 browserColumns.ts（容量搬迁，行为不变）：
// defaultColDef / rowClassRules 各只构造一次 ⇒ 对象身份稳定（ag-grid 会因这两块 prop
// 的变化重算列、重绘行），主题与高亮状态由闭包现读，语义与搬迁前逐字相同。
const defaultColDef = buildBrowserDefaultColDef(() => isDark.value)
const rowClassRules = buildBrowserRowClassRules(isHighlighted)

const autoSizeStrategy = computed(() => buildBrowserAutoSizeStrategy(autosizeMode.value))

watch(
  () => props.fileId,
  () => {
    // 切换文件后 Site/PassFail/显示测试列/元信息属于旧文件，重置避免误导；在途定位同理（不取消会在新文件同索引行 flash + 报旧序列号）
    serialGoto.cancel()
    passfail.value = ''
    siteFilter.value = ''
    selectedTestCols.value = []
    siteOptions.value = []
    numericColumns.value = []
    systemCols.value = []
    allCols.value = []
    colMeta.value = {}
    rowCount.value = 0
    failRowCount.value = 0
    dataLoaded.value = false
    if (props.fileId) {
      loadSeq++ // 递增代次：旧文件在途响应全部丢弃
      reload(false) // 换文件不 purge：上面那条 datasource 换身份已经把块和快照一起换掉了
    } else {
      clearGrid()
    }
  }
)

// Pass/Fail 切换 → 服务端重新分页（IRM purge 全量重载）。
// 300ms 防抖：快速连点 Pass/Fail/All 只发最后一次。
let passfailTimer: ReturnType<typeof setTimeout> | null = null
watch(passfail, () => {
  if (passfailTimer) clearTimeout(passfailTimer)
  passfailTimer = setTimeout(() => {
    passfailTimer = null
    if (props.fileId) reload()
  }, 300)
})

// Site 筛选改服务端（原本地即时过滤）→ 同样 300ms 防抖
let siteFilterTimer: ReturnType<typeof setTimeout> | null = null
watch(siteFilter, () => {
  if (siteFilterTimer) clearTimeout(siteFilterTimer)
  siteFilterTimer = setTimeout(() => {
    siteFilterTimer = null
    if (props.fileId) reload()
  }, 300)
})

watch(showHeaderCounts, () => {
  if (!props.fileId) return
  allCols.value = []; colMeta.value = {}; dataLoaded.value = false
  reload()
})

// 文件变更（删除等）后重新校验当前文件；若已被删除，后端 404 → 清空表格。
watch(() => filesStore.filesVersion, () => { if (props.fileId) reload() })

// 筛选/行数变化触发行重排 → 右键菜单索引失效，关闭
watch([rowCount, siteFilter], () => {
  closeBinMenu()
  closeHeaderMenu()
  closeRowHighlightMenu()
})

function clearGrid() {
  closeBinMenu()
  closeHeaderMenu()
  clearRowHighlights()
  clearMeta()
  // 文件没了（404/清空）：在途定位目标不留给下一个文件；已挂深链也要交还，否则 query 会留着
  if (pendingGoto.value) {
    pendingGoto.value = null
    emit('goto-consumed')
  }
  dataLoaded.value = false
}

/** IRM 取数闭包：getRows 读当前 ref 值（不快照）⇒ pass_filter / site_filter / sort 一律取最新值；
 *  交给网格的不是这个内容恒定的对象，而是下面那层按预算换身份的 computed。 */
const browseSource: IDatasource = {
  getRows: async (params) => {
    if (!props.fileId) {
      params.failCallback()
      return
    }
    const seq = ++loadSeq
    const page = Math.floor(params.startRow / blockSize.value) + 1
    // 定位参数只挂首包且只挂本文件的 pending 目标（后端也只认 page==1）
    const goto = page === 1 && pendingGoto.value?.fileId === props.fileId
      ? pendingGoto.value.target : null
    try {
      const resp = await datafilesApi.browse({
        datafile_id: props.fileId,
        page,
        page_size: blockSize.value,
        pass_filter: passfail.value,
        site_filter: siteFilter.value,
        sort_model: JSON.stringify(params.sortModel),
        filter_model: JSON.stringify(params.filterModel),
        include_counts: showHeaderCounts.value ? 1 : 0,
        ...(goto ? gotoQuery(goto) : {}),
      })
      const d = resp.data
      // 新旧响应都喂 grid（IRM 有块版本号守卫丢弃过期块数据）；块数据 zip 成行对象
      params.successCallback(zipBrowserRows(d), d.total)
      if (seq !== loadSeq) return // 旧代响应只喂 grid，不更新 refs
      applyMeta(d)
      dataLoaded.value = true
      if (goto) consumeGoto(goto, d.locate_index)
    } catch (e: any) {
      params.failCallback() // 失败块不自动重试
      if (e?.response?.status === 404) {
        clearGrid()
        emit('file-missing')
      }
      if (seq === loadSeq) loading.value = false
    }
  },
}

/** 身份随 (fileId, blockSize, maxBlocks) 更换 ⇒ 逼 ag-grid `setDatasource → resetCache` 重取 cacheParams 快照（为什么必须换身份：useIrmSizing.keyedDatasource） */
const datasource = computed(() => keyedDatasource(browseSource))

/** 首包带回了 locate_index：先交还标记（清 query），再把滚动/闪高亮交给 useSerialGoto */
function consumeGoto(target: GotoTarget, locateIndex: number | null | undefined) {
  pendingGoto.value = null
  emit('goto-consumed')
  serialGoto.run(target, locateIndex)
}

/** 重新加载：回顶部 +（除换文件外）清 IRM 全部块（purge 本身不重置滚动位置）。
 *  换文件走 `reload(false)`：datasource 换身份已经把块和 `cacheParams` 一起重建了，
 *  再 purge 就是对首块多打一次 `/browse/`（那条重复的 page=1 就是这么来的）。 */
function reload(purgeBlocks = true) {
  if (!props.fileId) return
  serialGoto.cancel() // 表格要按新筛选重建：旧定位的轮询作废（否则会对已经不该定位的行 flash + 报旧序列号）
  closeBinMenu()
  closeHeaderMenu()
  clearRowHighlights() // 行序/筛选已变，旧的显示行索引不再指向原行
  loading.value = true
  loadSeq++ // 新代次：旧在途响应不再更新 refs
  if (purgeBlocks) purgeCacheIfAlive()
  withLiveGrid((api) => api.ensureIndexVisible(0))
}

/** 导出透传后端用：看到的行 == 导出的行（模型构造在 browserColumns 的纯函数里）。 */
function currentGridModels(): { sort_model: string; filter_model: string } {
  return buildBrowserGridModels(gridApi.value)
}

const {
  exportingExcel, exportingCsv, excelProgress, excelQueuePosition, exportExcel, exportCsv,
} = useBrowserExport({
  fileId: () => props.fileId,
  passfail: () => passfail.value,
  siteFilter: () => siteFilter.value,
  gridModels: currentGridModels,
  filenameOf: (id) => props.files.find((f) => f.id === id)?.filename,
})
</script>

<style scoped src="./components/browser/data-browser-grid.css"></style>
