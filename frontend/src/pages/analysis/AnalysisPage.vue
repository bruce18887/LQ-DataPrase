<template>
  <div>
    <el-alert
      v-if="filesError"
      data-testid="analysis-files-error"
      type="error"
      :closable="false"
      show-icon
      :title="filesError"
    >
      <el-button data-testid="analysis-files-retry" size="small" @click="loadFiles"><el-icon><RefreshRight /></el-icon><span>重试</span></el-button>
    </el-alert>

    <el-empty v-else-if="files.length === 0" description="请先在数据管理页面上传数据文件" />

    <!-- 每个 tab 各自选文件、各自筛数据：页头不再有全局文件选择 -->
    <el-tabs v-else v-model="activeTab" type="border-card">
      <!-- 页签图标走 `<template #label>`：`label` 是字符串属性，装不下组件（实测补充第 1 行）。
           图标位一律 aria-hidden ⇒ 可访问名只剩正文，与 DashboardPage / SettingsPage 同范式；
           6px 间距来自 styles/utilities.css 的全站唯一出口，不在本页再抄一份。
           本页曾把图标写成 `label="&#128202; 单文件分析"`（数字字符引用）：渲染出来是真的 📊，
           但按码位匹配的字形闸看不见纯 ASCII 的引用——Task 12b 才补上解码，别写回实体形式。 -->
      <!-- ========== 单参数分析 tab ========== -->
      <el-tab-pane name="single-param">
        <template #label><el-icon aria-hidden="true"><DataAnalysis /></el-icon>单文件分析</template>
        <SingleParamTab :files="files" />
      </el-tab-pane>

      <!-- ========== 晶圆图 tab ========== -->
      <el-tab-pane name="wafer" lazy>
        <template #label><el-icon aria-hidden="true"><Wafer /></el-icon>晶圆图</template>
        <WaferMapPanel :files="files" />
      </el-tab-pane>

      <!-- ========== 多文件分析 tab ========== -->
      <el-tab-pane name="multi-file" lazy>
        <template #label><el-icon aria-hidden="true"><Files /></el-icon>多文件分析</template>
        <MultiFileTab :files="files" />
      </el-tab-pane>

      <!-- ========== 相关性工具 tab ========== -->
      <el-tab-pane name="correlation-tools" lazy>
        <template #label><el-icon aria-hidden="true"><Scatter /></el-icon>相关性对比</template>
        <CorrelationToolsTab :files="files" :active="activeTab === 'correlation-tools'" />
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
/**
 * 数据分析页装配层。
 *
 * 页面本身只负责两件事：拉一份文件列表给 4 个 tab，以及记住当前 tab。
 * 文件选择 / 参数列表 / 数据筛选 / 异常值处理全部在 tab 内部各持一份
 * （`stores/analysisTabs.ts`），互不影响 —— 旧结构里页头那一份
 * `selectedFileId` 会让任一 tab 改选择时静默换掉其他 tab 的数据源。
 */
import { ref, onActivated, watch } from 'vue'
// 页签与重试按钮图标：单文件分析 ↔ DashboardPage 的同一页签同形（DataAnalysis）；
// 多文件分析用 Files（多份文档，EP 里没有更近的语义位，且本屏未被占用）；
// RefreshRight 是重试族（与刷新/重置分开）。
// 晶圆图 / 相关性对比用本批自制件——前者与 WaferMapPanel / 各 Site 良率矩阵是同一个
// 「片」的语义，后者就是文件相关性卡上的同一个散点。
import { DataAnalysis, Files, RefreshRight } from '@element-plus/icons-vue'
import Wafer from '../../components/icons/Wafer.vue'
import Scatter from '../../components/icons/Scatter.vue'
import { datafilesApi } from '../../api/datafiles'
import { formatError } from '../../utils/error'
import { useAnalysisStore } from '../../stores/analysis'
import SingleParamTab from './components/SingleParamTab.vue'
import WaferMapPanel from './components/WaferMapPanel.vue'
import MultiFileTab from './components/MultiFileTab.vue'
import CorrelationToolsTab from './components/CorrelationToolsTab.vue'

const analysisStore = useAnalysisStore()

const files = ref<any[]>([])
const filesError = ref('')
const activeTab = ref(analysisStore.activeTab)

// 「进入即拉」只挂 onActivated（同 `DataManagement.vue` 的口径）：本页被
// `MainLayout.vue:12` 的 `<keep-alive :max="10">` 缓存，首次进入 mounted 与 activated
// **都**触发 —— 旧写法 `onMounted(loadFiles)` 加上 activated 里那一次，
// 一次导航发两条 `/files/options/`。刻意不再 onMounted。
onActivated(async () => {
  // keep-alive 回来时文件列表可能已变（数据管理页新增/删除）：重新拉一次，
  // 各 tab 的 useTabFileParams 会据此校验自己已选文件的有效性
  await loadFiles()
  // 仪表板「测试项总览」跳转可能在本页缓存期间改过 store，需回读
  activeTab.value = analysisStore.activeTab
})

async function loadFiles() {
  try {
    // 下拉只需要标量列：走轻量 options 端点（不算 stage/data_date、不 join owner），
    // 避免 page_size=9999 的全量列表序列化开销。include_error 保持旧下拉的可见范围。
    const { data } = await datafilesApi.getOptions({ include_error: 1 })
    files.value = Array.isArray(data) ? data : data.results || []
    filesError.value = ''
  } catch (e) {
    // 全局拦截器会弹一次 toast；这里保留页面内错误态与重试入口，
    // 让用户能区分「没有数据」和「请求失败」。
    filesError.value = formatError(e, '文件列表加载失败，请重试')
  }
}

watch(activeTab, (val) => { analysisStore.activeTab = val })
</script>

<style scoped>
/* sticky 顶栏（AnalysisTabLayout 的 .toolbar）要以 .content-area 为滚动祖先：
   EP 的 .el-tabs__content 默认 overflow:hidden 会把 sticky 困在 tab 内容盒里、
   相对页面滚动失效。放开后顶栏才能在滚到下方时贴住视口顶部。 */
:deep(.el-tabs__content) {
  overflow: visible;
}

:deep(.el-tabs--border-card) {
  background-color: var(--bg-2);
  border: 1px solid var(--border-2);
  border-radius: 8px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.06);
}

:deep(.el-tabs--border-card > .el-tabs__header) {
  background-color: var(--bg-3);
  border-bottom: 1px solid var(--border-2);
}

:deep(.el-tabs--border-card > .el-tabs__header .el-tabs__item) {
  color: var(--text-2);
  border-right: 1px solid var(--border-2);
}

:deep(.el-tabs--border-card > .el-tabs__header .el-tabs__item.is-active) {
  background-color: var(--bg-2);
  color: var(--brand);
  font-weight: 600;
}

:deep(.el-tabs--border-card > .el-tabs__header .el-tabs__item:hover) {
  color: var(--brand);
}

:deep(.el-empty) {
  --el-empty-description-color: var(--text-2);
}
</style>
