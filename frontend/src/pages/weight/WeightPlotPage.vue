<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { List, TrendCharts } from '@element-plus/icons-vue'
import { useWeightWorkspace } from './composables/useWeightWorkspace'
import { useEChartsTheme } from '../../utils/echarts-theme'
import { isCompareMode, maxSeriesCount } from './weightWorkspaceTypes'
import WeightChartPanel from './components/WeightChartPanel.vue'
import WeightEmptyState from './components/WeightEmptyState.vue'
import WeightFilterChips from './components/WeightFilterChips.vue'
import WeightTableView from './components/WeightTableView.vue'
import WeightWorkspaceCard from './components/WeightWorkspaceCard.vue'

const ws = useWeightWorkspace()
const { store } = ws
const {
  doc, visible, visibleBatches, visibleSlots, overlays, showMean, showLegend,
  errorText, busy, sources, groupNames, tableItemIndex,
} = storeToRefs(store)
const { colors } = useEChartsTheme()

const view = ref<'chart' | 'table'>('chart')
const fileInput = ref<HTMLInputElement | null>(null)

/** 双组对比模式：任两项都带两组系列才成立（spec §3.3）——图恒画两组均值。 */
const mode = computed(() => (doc.value && isCompareMode(doc.value) ? 'compare' : 'single'))

/** 每个可见测试项一张图（顺序跟文件里的项序，不跟勾选顺序）。 */
const visibleItems = computed(() => doc.value
  ? doc.value.items
    .map((item, itemIndex) => ({ item, itemIndex }))
    .filter(({ itemIndex }) => visible.value.includes(itemIndex))
  : [])

/** 「组内曲线」那排只在单组且所有测试项都 ≤4 条时出现；否则图上只画均值。 */
const showSlots = computed(() => mode.value === 'single'
  && !!doc.value && doc.value.items.every((it) => it.series.length <= 4))

/** 明细页签徽标：当前选中测试项的可见行数（与 WeightTableView 的 rowCount 同口径）。 */
const rowCount = computed(() => {
  const d = doc.value
  if (!d) return 0
  const it = d.items[tableItemIndex.value] ?? d.items[0]
  if (!it) return 0
  const series = it.series.filter((s) => visibleBatches.value.includes(s.group)).length
  if (mode.value === 'single') return series + (showMean.value ? 1 : 0)
  return series + visibleBatches.value.filter((g) => g === 1 || g === 2).length
})

function pickFile() {
  fileInput.value?.click()
}

async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  if (files.length) await ws.addFiles(files)
  input.value = ''            // 允许再次选择同一批文件
}
</script>

<template>
  <div class="weight-page">
    <input
      id="weight-file-input"
      ref="fileInput"
      type="file"
      accept=".csv,.txt,.h,.c,.xlsx"
      multiple
      class="sr-only"
      @change="onFileChange"
    >

    <el-alert
      v-if="errorText"
      data-testid="weight-error"
      type="error"
      :closable="false"
      show-icon
      :title="errorText"
      class="weight-error"
    />

    <template v-if="doc">
      <WeightWorkspaceCard
        :sources="sources"
        :doc-sources="doc.sources"
        :doc="doc"
        :group-names="groupNames"
        :show-mean="showMean"
        :show-legend="showLegend"
        :busy="busy"
        @pick="pickFile"
        @remove="ws.removeSource"
        @set-group="ws.setSourceGroup"
        @update:group-names="(value) => (store.groupNames = value)"
        @toggle-legend="store.showLegend = !store.showLegend"
        @toggle-mean="store.showMean = !store.showMean"
        @clear-all="store.clear()"
        @export-xlsx="ws.exportXlsx"
      />

      <WeightFilterChips
        :items="doc.items"
        :visible="visible"
        :visible-batches="visibleBatches"
        :compare="mode === 'compare'"
        :show-slots="showSlots"
        :slot-total="maxSeriesCount(doc)"
        :visible-slots="visibleSlots"
        :group-names="groupNames"
        @update:visible="(value) => (store.visible = value)"
        @update:visible-batches="(value) => (store.visibleBatches = value)"
        @update:visible-slots="(value) => (store.visibleSlots = value)"
      />

      <!-- 页签只做导航，内容由下面两块按 view 自己渲染（同 BinSiteCrossTable 的写法）：
           画廊用 v-show 保住多个 ECharts 实例（切回来只 resize，不重新 init），
           明细表用 v-if，全 Code 列只在进入该页签时才构建。 -->
      <el-tabs v-model="view" class="weight-tabs">
        <!-- 页签名只由 #label 插槽给（原先 label="…" 与插槽并存 = 同一份名字写两处）；
             图标位 aria-hidden，可访问名仍是「正文 + .tab-badge 计数」（与 DataManagement 同口径，
             故不补 aria-label）。字形：图表 → TrendCharts（同屏图种义已有 QQPlot 自制件，不复用）；
             数值明细 → List（行式明细；`Tickets` 读作票券，不取）。 -->
        <el-tab-pane name="chart">
          <template #label><el-icon aria-hidden="true"><TrendCharts /></el-icon>图表<span class="tab-badge">{{ visibleItems.length }}</span></template>
        </el-tab-pane>
        <el-tab-pane name="table">
          <template #label><el-icon aria-hidden="true"><List /></el-icon>数值明细<span class="tab-badge">{{ rowCount }}</span></template>
        </el-tab-pane>
      </el-tabs>

      <main v-show="view === 'chart'" class="weight-gallery" aria-label="每个测试项一张图">
        <WeightChartPanel
          v-for="{ item, itemIndex } in visibleItems"
          :key="itemIndex"
          :item="item"
          :item-index="itemIndex"
          :mode="mode"
          :show-mean="showMean"
          :show-legend="showLegend"
          :visible-slots="visibleSlots"
          :overlay-keys="overlays[itemIndex] ?? []"
          :group-names="groupNames"
          @update:overlay-keys="(keys) => (store.overlays = { ...store.overlays, [itemIndex]: keys })"
        />

        <div v-if="!visibleItems.length" class="weight-gallery-empty">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 3v18h18" />
            <path d="m7 15 4-5 3 3 5-7" />
          </svg>
          <span class="title">未选择测试项</span>
          <span class="desc">在「测试项」里勾选要画的项，或点“全选”。</span>
        </div>
      </main>

      <WeightTableView
        v-if="view === 'table'"
        :doc="doc"
        :show-mean="showMean"
        :colors="colors.seriesColors"
        :mode="mode"
        :group-names="groupNames"
        :visible-batches="visibleBatches"
      />
    </template>

    <WeightEmptyState v-else @pick="pickFile" />
  </div>
</template>

<style scoped>
.weight-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
}

.weight-error {
  flex: 0 0 auto;
}

.weight-tabs :deep(.el-tabs__header) {
  margin-bottom: 0;
}

.weight-tabs :deep(.el-tabs__item) {
  font-size: var(--p-fs-small);
  font-weight: 600;
}

/* 空 pane 只当导航用，别留 EP 默认的内容盒高度 */
.weight-tabs :deep(.el-tabs__content) {
  padding: 0;
}

.tab-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  margin-left: 6px;
  padding: 0 5px;
  border-radius: var(--p-radius-full);
  background: color-mix(in srgb, var(--brand) 14%, transparent);
  color: var(--brand);
  font-size: var(--p-fs-micro);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.weight-gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(460px, 1fr));
  gap: 14px;
  align-items: start;
}

.weight-gallery-empty {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 260px;
  border: 1px dashed var(--border-2);
  border-radius: var(--p-radius-lg);
  background: color-mix(in srgb, var(--bg-2) 35%, transparent);
  color: var(--text-2);
}

.weight-gallery-empty svg {
  width: 30px;
  height: 30px;
  color: var(--text-3);
  opacity: 0.7;
}

.weight-gallery-empty .title {
  font-size: var(--p-fs-small);
  font-weight: 600;
  color: var(--text);
}

.weight-gallery-empty .desc {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}
</style>
