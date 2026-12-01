<template>
  <div class="data-mgmt">
    <!-- Tabs -->
    <div class="tabs-wrapper">
      <!-- 2026-11-30 Task 12b（B5）：容器补 role="tablist" + 组名，七对页签/面板按 key 成对
           （id / aria-controls / aria-labelledby）——没有这三样，读屏器只看到七颗孤立按钮。
           键序导航（roving tabindex + 左右箭头）**本批不补**，见交付报告。 -->
      <div class="tabs-nav" role="tablist" aria-label="数据管理页签">
        <!-- 页签范式照 Sidebar.vue:37–64（数组存组件 + `<component :is>`），但**刻意不写它的
             `:aria-label`**（Global Constraint 4 的偏离，已记账）：那里写是因为折叠态 .menu-label
             走 v-show，正文被移出无障碍树；这里 .tab-label 常驻，正文自己就是可访问名，且 Chromium
             实测 name = 「文件列表 12」（正文 + .tab-badge 计数）。补一条裸 `:aria-label="tab.label"`
             反而把计数从可访问名里挤掉。前提是图标位 aria-hidden（EP 图标本身零 title/aria-*）。
             该性质由 test/unit/dataIconGate.spec.ts「页签不补 aria-label」那条钉住，勿改成显式 label。
             `aria-controls`/`id` 不参与名字计算，加上它们不改变上面这条性质。 -->
        <button
          v-for="tab in tabs"
          :key="tab.key"
          role="tab"
          :id="`tab-${tab.key}`"
          :aria-controls="`panel-${tab.key}`"
          :aria-selected="activeTab === tab.key"
          :class="['tab-btn', { active: activeTab === tab.key }]"
          @click="selectTab(tab.key)"
        >
          <el-icon class="tab-icon" aria-hidden="true"><component :is="tab.icon" /></el-icon>
          <span class="tab-label">{{ tab.label }}</span>
          <span v-if="tab.key === 'files' && fileTotal" class="tab-badge">{{ fileTotal }}</span>
          <span v-if="tab.key === 'batch' && batchTotal" class="tab-badge">{{ batchTotal }}</span>
        </button>
      </div>
    </div>

    <!-- Content -->
    <div class="tab-content">
      <!-- 文件列表（单文件：上传、表头筛选、组合批次） -->
      <div v-show="activeTab === 'files'" role="tabpanel" id="panel-files" aria-labelledby="tab-files" class="content-section fade-in">
        <FileListTab
          :active="activeTab === 'files'"
          @view-file="viewFile"
          @analyze-file="analyzeFile"
          @row-click="onRowClick"
          @total-change="fileTotal = $event"
          @open-combination="openCombination"
        />
      </div>

      <!-- 组合管理（组合文件 + 内嵌来源批次目录） -->
      <div v-show="activeTab === 'batch'" role="tabpanel" id="panel-batch" aria-labelledby="tab-batch" class="content-section fade-in">
        <CombinationDataTab
          :active="activeTab === 'batch'"
          :active-file-id="activeFileId ?? undefined"
          :combination-to-open="combinationToOpen"
          @file-selected="onFileManagerSelect"
          @total-change="batchTotal = $event"
          @open-report="onOpenCombinationReport"
          @opened="combinationToOpen = null"
        />
      </div>

      <!-- 查看文件数据（多标签：一个标签一份独立表格实例，各自的筛选/固定列/滚动位置互不影响） -->
      <div v-show="activeTab === 'view'" role="tabpanel" id="panel-view" aria-labelledby="tab-view" class="content-section fade-in">
        <ViewFileTabs
          :tabs="viewTabsWithLabel"
          :active-id="activeViewTabId"
          :max="VIEW_TAB_MAX"
          @activate="activateViewTab"
          @close="closeViewTab"
          @add="addViewTab"
        />
        <!-- everActive 门控挂载：没被点开过的标签**一个请求都不发**（v-if 挡在组件之前）；
             每份挂起来的实例 = 一次 /summary/（由 DataQualityBar 发）+ 它自己的 ag-grid 块请求。
             账号设置在 Task 6b 后走 stores/userSettings，全文档只由路由守卫拉一次，与标签数无关。
             ⇒ 标签开满时 /summary/ 的上限是 VIEW_TAB_MAX(=4) 发。这是**上限口径、不是实测**：
             本轮没数过单次导航的 /summary/ 条数，也没有守卫钉它
             （在册：docs/tasks/todo.md「整改后遗留清单」的「/summary/ 请求数无守卫」那条）。
             v-show 切换保住各实例的滚动位置 -->
        <template v-for="t in viewTabs" :key="t.id">
          <!-- 传全量 `files`（不是 selectableFiles）：本组件用 col_count 算驻留上限，
               隐藏文件也必须能被认出来，否则列数掉回兜底 -->
          <DataBrowserAgGrid
            v-if="t.everActive"
            v-show="t.id === activeViewTabId"
            :file-id="t.fileId"
            :files="files"
            :active="activeTab === 'view' && t.id === activeViewTabId"
            :goto-target="t.goto"
            @update:file-id="t.fileId = $event"
            @file-missing="onFileMissing(t)"
            @goto-consumed="onGotoConsumed(t)"
            @goto-files="activeTab = 'files'"
          />
        </template>
      </div>

      <!-- 导出工具 -->
      <div v-show="activeTab === 'export'" role="tabpanel" id="panel-export" aria-labelledby="tab-export" class="content-section fade-in">
        <!-- 横幅是候选面（隐藏文件不该被选），下面那条 ExportToolsTab 是元数据面（要认得出隐藏文件） -->
        <ActiveFileBanner v-model="activeFileId" :files="selectableFiles" />
        <ExportToolsTab :files="files" :file-id="activeFileId" />
      </div>

      <!-- 文件对比 -->
      <div v-show="activeTab === 'compare'" role="tabpanel" id="panel-compare" aria-labelledby="tab-compare" class="content-section fade-in">
        <!-- active 控制重型结果表格的挂载：切走即卸载 DOM，避免切 tab 卡顿 -->
        <FileCorrelationSection :files="selectableFiles" :active="activeTab === 'compare'" />
      </div>

      <!-- Gage Summary -->
      <div v-show="activeTab === 'gage'" role="tabpanel" id="panel-gage" aria-labelledby="tab-gage" class="content-section fade-in">
        <GageSummary
          :files="selectableFiles"
          :combination-id="reportContext?.kind === 'gage' ? reportContext.combinationId : null"
          :combination-name="reportContext?.kind === 'gage' ? reportContext.combinationName : null"
        />
      </div>

      <!-- Buyoff Form -->
      <div v-show="activeTab === 'buyoff'" role="tabpanel" id="panel-buyoff" aria-labelledby="tab-buyoff" class="content-section fade-in">
        <BuyoffForm
          :files="selectableFiles"
          :combination-id="reportContext?.kind === 'buyoff' ? reportContext.combinationId : null"
          :combination-name="reportContext?.kind === 'buyoff' ? reportContext.combinationName : null"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, onActivated, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { List, Box, Search, Download, Folder, Memo } from '@element-plus/icons-vue'
import Gage from '../../components/icons/Gage.vue'
import api from '../../api'
import { useFilesStore } from '../../stores/files'
import { useAnalysisStore } from '../../stores/analysis'
import { useSingleTabStore } from '../../stores/analysisTabs'
import ActiveFileBanner from './components/browser/ActiveFileBanner.vue'
import ViewFileTabs, { type ViewFileTab } from './components/browser/ViewFileTabs.vue'
import FileListTab from './components/FileListTab.vue'
import CombinationDataTab from './components/combination/CombinationDataTab.vue'
import DataBrowserAgGrid from './DataBrowserAgGrid.vue'
import ExportToolsTab from './ExportToolsTab.vue'
import GageSummary from './GageSummary.vue'
import BuyoffForm from './BuyoffForm.vue'
import FileCorrelationSection from './components/correlation/FileCorrelationSection.vue'

// 用于导出下拉与当前文件名解析的轻量全量列表（FileListTab 自管分页列表）。
// shallowRef：page_size=9999 时这是全仓最大的一份列表（实测 9999 条 ≈ 51.8KB），
// 它只在 loadFiles 里整体替换（`files.value = data.results || data` 那一行），
// 七处绑定（四候选 + 三元数据）全部只读或先拷贝再 sort。
//
// ⚠ 这份列表同时承担**两种互斥的消费**，取哪一份是每个绑定点自己的事：
//  - 候选面（自带 FileSelect 的四处选择器：导出横幅 / 文件对比 / Gage / Buyoff）要的是
//    「能被选进一次新分析的文件」⇒ 隐藏文件不在内，用下面的 `selectableFiles`；
//  - 元数据面（DataBrowserAgGrid 的 `col_count`、ExportToolsTab 与 `viewTabsWithLabel`
//    的文件名解析）要的是「认得出我已经在看的那个文件」⇒ 隐藏文件也必须在内，用 `files`。
// 所以请求本身是**全量**（带 `include_hidden=1`），排除隐藏只在候选那一侧做：
// 若把排除塞进请求，行点击打开的隐藏文件在「查看数据」里会显示「未选择文件」、
// `col_count` 还会掉回 useIrmSizing 的兜底值（终审 Important #1）。
const files = shallowRef<any[]>([])
/** 候选面用的子集：只去掉软隐藏文件，其余字段与 `files` 同源。 */
const selectableFiles = computed(() => files.value.filter((f: any) => !f.is_hidden))
const fileTotal = ref(0)
const batchTotal = ref(0)
const combinationToOpen = ref<number | null>(null)
const activeTab = ref('files')
const filesStore = useFilesStore()
const router = useRouter()
const route = useRoute()
const analysisStore = useAnalysisStore()

// ── 查看数据的多文件标签页 ──
// 上限 4：每份表格实例是一个 ag-grid（IRM 驻留上限按列数动态：窄文件仍是 20 块，
// 宽文件由 blockCap.maxBlocksInCache 压低，× blockSize）
// + 一次 /summary/（DataQualityBar）。账号设置自 Task 6b 起不再是每实例一发 ——
// 全文档只有路由守卫那一次 GET（stores/userSettings），与标签数无关。
// 再往上加收益递减、内存与请求数线性涨。
const VIEW_TAB_MAX = 4
let viewTabSeq = 0
function newViewTab(fileId: number | null): ViewFileTab {
  return { id: ++viewTabSeq, fileId, label: '', everActive: true }
}
const viewTabs = ref<ViewFileTab[]>([newViewTab(null)])
const activeViewTabId = ref(viewTabs.value[0].id)

const viewTabsWithLabel = computed(() =>
  viewTabs.value.map((t) => ({
    ...t,
    label: t.fileId === null ? '' : (files.value.find((f) => f.id === t.fileId)?.filename ?? ''),
  })),
)

/**
 * 「当前文件」= 活动标签页的文件。
 *
 * 保留 get/set 双向是因为有三条既有通路把它当可写状态用：文件列表点行（预览）、
 * 导出工具横幅选文件、批次数据里选文件 —— 它们都应当改的是**当前那个标签**，
 * 而不是新开一个。改成 computed 写入即让这些通路一行都不用动。
 */
const activeFileId = computed<number | null>({
  get: () => viewTabs.value.find((t) => t.id === activeViewTabId.value)?.fileId ?? null,
  set: (v) => {
    const t = viewTabs.value.find((x) => x.id === activeViewTabId.value)
    if (t) t.fileId = v
  },
})

function activateViewTab(id: number) {
  const t = viewTabs.value.find((x) => x.id === id)
  if (!t) return
  t.everActive = true
  activeViewTabId.value = id
}

function addViewTab() {
  if (viewTabs.value.length >= VIEW_TAB_MAX) return
  const t = newViewTab(null)
  viewTabs.value.push(t)
  activeViewTabId.value = t.id
}

function closeViewTab(id: number) {
  if (viewTabs.value.length <= 1) return
  const idx = viewTabs.value.findIndex((t) => t.id === id)
  if (idx < 0) return
  const wasActive = activeViewTabId.value === id
  viewTabs.value.splice(idx, 1)
  if (wasActive) {
    // 优先落在右边邻居（像浏览器关标签），关的是最后一个则回落一格
    activateViewTab(viewTabs.value[Math.min(idx, viewTabs.value.length - 1)].id)
  }
}

interface ReportContext {
  kind: 'gage' | 'buyoff'
  combinationId: number | null
  combinationName: string | null
  fileIds: number[]
}

const reportContext = ref<ReportContext | null>(null)

function onOpenCombinationReport(payload: ReportContext) {
  reportContext.value = payload
  activeTab.value = payload.kind
}

function openCombination(combinationId: number) {
  combinationToOpen.value = combinationId
  activeTab.value = 'batch'
}

function selectTab(key: string) {
  reportContext.value = null
  activeTab.value = key
}

// 页签图标走 Sidebar 同款范式（Global Constraint 4）：数组存组件、渲染点 `<component :is>`。
// 旧写法 `icon: '📋'` 是字符串，装不下组件（实测补充第 1 行）；图标位 aria-hidden，
// 可访问名由 .tab-label 的纯中文正文承担，e2e 的按名断言不带图标名。
// `gage` 换自制 `Gage`：与 `GageSummary.vue` 卡头同一概念，同屏两形会互读。
const tabs = [
  { key: 'files', label: '文件列表', icon: List },
  { key: 'batch', label: '组合管理', icon: Box },
  { key: 'view', label: '查看数据', icon: Search },
  { key: 'export', label: '导出工具', icon: Download },
  { key: 'compare', label: '文件对比', icon: Folder },
  { key: 'gage', label: 'Gage Summary', icon: Gage },
  { key: 'buyoff', label: 'Buyoff Form', icon: Memo },
]

async function loadFiles() {
  try {
    // 查看数据/导出工具顶部的文件下拉需能选任意文件，不能受默认分页（20 条）限制。
    // `page_size` 必须留在参数首位：`e2e/data/data.spec.ts` 的两条判据把
    // `?page_size=9999` 紧跟在问号后锚住（位序变了计数会归零）。
    // `include_hidden=1` = 全量（元数据面）—— 候选面的排除见 `selectableFiles`。
    const { data } = await api.get('/files/', { params: { page_size: 9999, include_hidden: 1 } })
    files.value = data.results || data
  } catch {
    // ⚠ 这里**不能**清成 []（评审 A-1，2026-10-23 收口）：`files` 是每份表格实例
    // `col_count` 的唯一来源（useIrmSizing → blockCap），清空 = 「列数未知」= 驻留上限
    // 从算出来的值弹回 20 块；而它同时是 datasource 的身份之一 ⇒ 场上每个仍挂载的 grid
    // （v-show 下最多 4 个）各丢一次缓存、各重发 `page=1`。也就是说**恰恰在列表拉不到
    // 这种压力形状下**，保留量比整改前更大（500 行 × 1,728 列 × 20 块）。
    // 所以：宁可下拉里的条目旧一次，也不清列表；真正 col_count 拿不到的新文件由
    // useIrmSizing.retentionColCount 用已加载列宽兜底。
    //
    // 空 catch 是**有意的**（与 SettingsPage.saveSettings 同一条约定）：出声交给 axios 拦截器。
    // 本页既不自造 toast 也不标 `silent`，两条理由都在 2026-10-23 收口池里实测过：
    // ① 进 /data 一次会发 5 条 `/files/**`（列表 ×2、product_codes、format_types、list_tags），
    //    拦截器已经响了一次，页面再补一句就是两条同族 `.el-message--error`，按文案取 toast 的
    //    `e2e/global/error-handling.spec.ts` 随即撞 strict mode 歧义；
    // ② 页面那句本来也只是重复 —— `formatError` 对无响应恒返回「无法连接服务器，请检查网络」、
    //    对有响应取后端 message（`utils/error.ts:76/89`），我们的兜底串实际到不了；
    //    而给它配一次性闸门会让第二次以后的同类失败**彻底静音**（`silent` 挡掉拦截器那句，
    //    闸门又挡掉自己那句 ⇒ 零条提示，比整改前更糟）。
  }
}

/**
 * 「查看」按钮：该文件已在某个标签页里就激活它，否则占一个空白标签或新开一个。
 * 空白标签优先就地填入 —— 刚点过「+」的人要的就是「在这儿打开」，不该留一个空坑。
 */
function viewFile(id: number, _filename?: string) {
  activeTab.value = 'view'
  const existing = viewTabs.value.find((t) => t.fileId === id)
  if (existing) {
    activateViewTab(existing.id)
    return
  }
  const blank = viewTabs.value.find((t) => t.fileId === null)
  if (blank) {
    blank.fileId = id
    activateViewTab(blank.id)
    return
  }
  if (viewTabs.value.length >= VIEW_TAB_MAX) {
    ElMessage.warning(`最多同时打开 ${VIEW_TAB_MAX} 个文件，请先关闭一个标签页`)
    return
  }
  const t = newViewTab(id)
  viewTabs.value.push(t)
  activeViewTabId.value = t.id
}

// 点行 = 在**当前标签页**里预览这个文件（不新开标签，也不动导出工具的选择）
function onRowClick(id: number, _filename?: string) {
  activeFileId.value = id
}

/**
 * 深链消费：`/data?tab=view&fileId&serial&serialCol&param`（分析页「查看数据」写入，spec §6.3）。
 *
 * 只在**有可定位序列号**时才挂 goto：手改出来的 `?tab=view&fileId=…` 仍应只是「打开看」，
 * 不该先弹一句「未能在该文件中找到所选芯片」。空白串/缺失序列号一律跳过定位部分。
 *
 * 幂等：已挂了 goto 的标签直接返回 —— 首次进入 mounted 与 activated 都会跑本函数，
 * 不设这道闸就会换一个新对象身份再喂给表格，触发一次多余的 page=1 重取。
 *
 * 打不开也要把 query 消费掉，否则刷新/回退会一直重放这条深链：标签满 4 且无空白页时
 * `viewFile` 已弹过「最多同时打开…」警告，这里补 `router.replace`（不消费就是警告一次、
 * 之后每次导航再警告一次）。`fileId` 非正数（0/负数不是合法文件）直接不开标签。
 */
function readGotoQuery() {
  if (route.query.tab !== 'view' || !route.query.fileId) return
  const id = Number(route.query.fileId)
  if (!Number.isFinite(id) || id <= 0) return
  viewFile(id)
  const serial = String(route.query.serial ?? '').trim()
  if (!serial) return
  const tab = viewTabs.value.find((t) => t.fileId === id)
  if (!tab) {
    if (Object.keys(route.query).length) router.replace({ query: {} })
    return
  }
  if (tab.goto) return
  tab.goto = {
    serial,
    serialCol: route.query.serialCol ? String(route.query.serialCol) : undefined,
    site: route.query.site ? String(route.query.site) : undefined,
    siteCol: route.query.siteCol ? String(route.query.siteCol) : undefined,
    param: String(route.query.param ?? ''),
  }
}

/** 表格已消费 goto（定位完成或确认找不到）：清标记并丢掉 query，防止刷新/回退重复定位 */
function onGotoConsumed(tab: ViewFileTab) {
  tab.goto = null
  if (Object.keys(route.query).length) router.replace({ query: {} })
}

/**
 * 「分析」入口（2026-11-29）：把单文件 tab 的上下文写成这一行，再跳分析页。
 *
 * 只写「单文件分析」那一份 store —— 其他 tab 的文件选择与它无关（R5：跨上下文切换必须
 * 在入口显式重置，所以 `selectedParam` 一并清空，否则会在新文件里留下上一个文件的参数名，
 * 由 `useTabFileParams` 的「预设参数仍在列表里就保留」策略接住）。与仪表板
 * `TestItemOverviewSection.goToAnalysis` 同一写法，只是这里没有目标参数。
 *
 * `presetFileId` 是「候选面尚未刷新」期间的权威标记：分析页被 keep-alive 缓存时，
 * 它的 `files` 还是旧快照、不含刚上传的文件；写入 fileId 的那一拍
 * `useTabFileParams` 的校验会判「不在列表」而回退成记忆/最新文件。带上这个标记，
 * 校验只在 options 重拉完成后（列表换新）才恢复，见 composable 内注释。
 */
function analyzeFile(id: number) {
  const singleTab = useSingleTabStore()
  singleTab.presetFileId = id
  singleTab.fileId = id
  singleTab.selectedParam = ''
  analysisStore.activeTab = 'single-param'
  router.push('/analysis')
}

function onFileManagerSelect(fileId: number) {
  activeFileId.value = fileId
  activeTab.value = 'view'
  loadFiles()
}

// 某个标签页正在看的文件被删除（DataBrowserAgGrid 收到后端 404）→ 只清那一个标签，
// 避免「查看数据 / 导出」页残留已删除文件的状态。
function onFileMissing(tab: ViewFileTab) {
  tab.fileId = null
}

// SFTP 导入等外部操作后自动刷新文件列表
watch(() => filesStore.filesVersion, () => { loadFiles() })

// 深链读 query：mounted 与 activated 都要挂。keep-alive 下**第二次**从分析页跳进来
// 只触发 activated（页面实例是缓存的那个），只挂 onMounted 的话深链会静默失效。
// 本函数不碰 loadFiles，所以不会重现下面那条「mounted + activated 双发 /files/」的问题。
onMounted(readGotoQuery)
onActivated(readGotoQuery)

// 「进入即拉」只挂 onActivated —— 这里刻意**不写** onMounted，是承重的而不是漏的：
// `MainLayout.vue:12` 用 `<keep-alive :max="10">` 包本页，首次进入 mounted 与 activated
// **都**触发，两处各调一次 loadFiles ⇒ 一次导航发两条 `GET /files/?page_size=9999`
// （生产实测 2026-10-22：每条导航到数据管理都翻倍，正撞在渲染进程最忙的那几百毫秒上）。
// activated 在 mounted 之后的同一帧 post-flush 里跑，首屏不因此多等一个 tick。
// 判据：`e2e/data/data.spec.ts`「进数据管理页只发一次全量文件列表」（放 data 档是因为
// `affected-rules.mjs:35` 把 `pages/data/` 只映射到 data+exports，换档就抓不到本改）。
onActivated(loadFiles)
</script>

<style scoped>
/* ============================
   Page Container
   ============================ */
.data-mgmt {
  padding: 0 0 24px 0;
  min-height: 100%;
}

/* ============================
   Tabs Navigation
   ============================ */
.tabs-wrapper {
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
  padding: 0 32px;
}

.tabs-nav {
  display: flex;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--border-2) transparent;
}

.tab-btn {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 6px;
  padding: 12px 18px;
  background: transparent;
  border: none;
  cursor: pointer;
  font-size: var(--p-fs-small);
  font-weight: 500;
  color: var(--text-3);
  white-space: nowrap;
  transition: background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
}

.tab-btn:hover {
  color: var(--text);
  background: var(--bg-2);
  border-radius: 8px 8px 0 0;
}

.tab-btn.active {
  color: var(--brand);
  font-weight: 600;
  border-bottom-color: var(--brand);
}

.tab-icon {
  font-size: var(--p-fs-base);
  /* 页签正文是 --text-3（浅色底 2.54:1，2026-11-29 实测），emoji 位图不吃色看不出来，
     换成吃 currentColor 的 SVG 后会一起淡下去，故图标位单独提到 --text-2
     （Global Constraint 6，与 Sidebar .menu-icon 同一口径）。间距不新写规则：
     .tab-btn 本就是 gap: 6px，全站那条 .el-tabs__item .el-icon 出口留给 el-tabs 用。 */
  color: var(--text-2);
}

/* 激活态图标跟正文一起转品牌色，否则停在 --text-2 上看不出选中（双主题同一出口） */
.tab-btn.active .tab-icon {
  color: var(--brand);
}

.tab-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  background: var(--brand);
  color: var(--text-inverse);
  border-radius: 9px;
  font-size: var(--p-fs-micro);
  font-weight: 700;
  line-height: 1;
}

/* ============================
   Tab Content
   ============================ */
.tab-content {
  padding: 20px 32px 0;
}

.content-section {
  min-height: 400px;
}

/* Fade-in animation */
.fade-in {
  animation: fadeIn 0.25s ease-out;
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: translateY(0); }
}

/* ============================
   Night Theme Overrides
   ============================ */
:root[data-theme="night"] .tab-btn:hover {
  background: rgba(255, 255, 255, 0.05);
}

:root[data-theme="night"] .tab-badge {
  background: var(--brand);
  color: var(--text-inverse);
}
</style>
