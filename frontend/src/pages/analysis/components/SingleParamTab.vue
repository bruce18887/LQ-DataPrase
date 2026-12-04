<template>
  <AnalysisTabLayout :loading="histLoading" class="single-param-tab">
    <template #toolbar>
      <!-- 冻结行（sticky）：文件选择 + 参数选择 + 图表勾选，向下滚动始终可见。勾选文案=图名、图标与 ChartDock 同源 -->
      <div class="control-panel__main">
        <AnalysisFilePicker
          v-model="fileId"
          :files="files"
          scope="single"
          :loading="tabLoading"
        />
        <ParamSelector
          :params="params"
          v-model:selected-param="localSelectedParam"
          popper-class="dp-param-popper-single"
          inline
        />
        <div class="chart-toggles">
          <el-checkbox v-model="showHistogram" size="small" data-testid="chart-toggle-hist"><el-icon aria-hidden="true"><Histogram /></el-icon> 直方图</el-checkbox>
          <el-checkbox v-model="showSerial" size="small" data-testid="chart-toggle-serial"><el-icon aria-hidden="true"><Share /></el-icon> 序列分布</el-checkbox>
          <el-checkbox v-model="showQQPlot" size="small" data-testid="chart-toggle-qq"><el-icon aria-hidden="true"><QQPlot /></el-icon> QQ 图</el-checkbox>
          <el-checkbox v-model="showBoxPlot" size="small" data-testid="chart-toggle-box"><el-icon aria-hidden="true"><BoxPlot /></el-icon> 箱线图</el-checkbox>
          <el-checkbox v-model="showSite3D" size="small" data-testid="chart-toggle-site3d"><el-icon aria-hidden="true"><Site3D /></el-icon> 3D柱状图</el-checkbox>
        </div>
      </div>
    </template>

    <template #toolbar-2>
      <!-- 数据口径行（异常值处理 · 敏感度 · 数据筛选）：随内容滚动 -->
      <div class="control-panel__filters">
        <DataFilterSection
          variant="bar"
          v-model:ignore-no-limit="ignoreNoLimit"
          v-model:ignore-no-test-value="ignoreNoTestValue"
          v-model:data-only-bin1="dataOnlyBin1"
          v-model:only-fail-test-item="onlyFailTestItem"
          v-model:only-low-cpk="onlyLowCpk"
          v-model:outlier-handling="outlierHandling"
          v-model:iqr-multiplier="iqrMultiplier"
          show-exclusions
          :current-param="localSelectedParam"
          :current-param-limits="paramLimits"
          :excluded-row-count="excludedRowCount"
          v-model:exclusion-rules="exclusionRules"
        />
      </div>
    </template>

    <template #left-panel>
      <ChartConfigPanel
        v-model:chart-config="chartConfig"
        v-model:range-type="rangeType"
        v-model:custom-low="customLow"
        v-model:custom-high="customHigh"
      />
      <RangeComparisonTable :range-table-data="rangeTableData" :range-type="rangeType" />
      <SiteStatsTable :site-stats="siteStats" :site-stats-error="siteStatsError" :site-stats-only-item-fail="siteStatsOnlyItemFail" :data-only-bin1="dataOnlyBin1" v-model:site-only-item-fail="siteOnlyItemFail" />
      <QQPlotStatsTable v-if="showQQPlot && qqResult" :result="qqResult" />
      <BoxPlotStatsTable
        v-if="showBoxPlot && currentBoxPlotData && !boxPlotLoading"
        :data="currentBoxPlotData"
        :group-by="groupBy"
      />
      <el-skeleton
        v-else-if="showBoxPlot && boxPlotLoading"
        :rows="4"
        animated
        style="margin-top: 8px;"
      />
    </template>

    <template #right-panel>
      <!-- 排除后无剩余数据是中性状态、不是错误：不能复用 ErrorBanner（报红 +「重试」越点越红）。
           两条来源合成一个空态：① `exclusionsExhausted`（参数列表快路径先被全排除）；② `empty_exclusions`。 -->
      <div
        v-if="exclusionsEmptyState"
        class="exclusion-empty-state"
        data-testid="exclusion-exhausted"
      >
        <span>排除后没有剩余数据</span>
        <button
          type="button"
          data-testid="exclusion-clear-empty"
          @click="exclusionRules = []"
        >清除排除规则</button>
      </div>
      <ErrorBanner
        v-else-if="histError"
        :message="histError"
        title="直方图数据加载失败"
        @retry="loadHistogram"
      />
      <!-- 统计摘要（单行紧凑条）：位于图表上方 -->
      <StatsSummary :stat-cards="statCards" />

      <!-- 图表：可停靠拼格区（el-splitter 拖分隔条改高宽 + 标题栏手柄拖拽换布局 + 持久化） -->
      <ChartDock v-if="dockVisible" :active-keys="activeChartKeys" @close="closeChart">
        <template #hist>
          <HistogramChart
            v-if="histResult"
            :result="histResult"
            :chart-config="chartConfig"
            :range-type="rangeType"
            :bar-width-percent="barWidthPercent"
            :bar-overlap-percent="barOverlapPercent"
            :selected-param="localSelectedParam"
            :outlier-handling="outlierHandling"
            enable-selection @create-subset="subsetPanels.create"
            @exclude-selection="excludeSelection" @view-data="jumpToViewData"
          />
          <el-empty v-else description="直方图数据加载中" />
        </template>

        <template #serial>
          <!-- 无序列号列等错误：优先提示，避免渲染残留旧数据或空图 -->
          <el-alert
            v-if="serialError"
            :title="serialError"
            type="error"
            show-icon
            :closable="false"
            class="serial-error-alert"
          />
          <SerialChart
            v-else-if="serialDistData"
            :data="serialDistData"
            :outlier-handling="outlierHandling"
            :split-by-site="splitBySite"
            :symbol-size="effSize"
            :opacity="effOpacity"
            :range-type="rangeType"
            :jitter="jitter"
            enable-selection @view-data="jumpToViewData"
          />
          <el-empty v-else description="当前参数无序列分布数据，请选择其他参数" />
        </template>

        <template #qq>
          <QQPlotChart
            :file-id="fileId"
            :param="localSelectedParam"
            :visible="showQQPlot"
            :result="qqResult"
            :loading="qqLoading"
            :error="qqError"
            :outlier-handling="outlierHandling"
          />
        </template>

        <template #box>
          <div class="box-chart-host">
            <el-skeleton
              v-if="boxPlotLoading"
              :rows="6"
              animated
              style="position: absolute; inset: 0; z-index: 10; background: var(--el-bg-color);"
            />
            <BoxPlotChart
              :data="currentBoxPlotData"
              :error="boxPlotError"
              :show-jitter="showJitter"
              :visible="showBoxPlot"
              :group-kind="groupBy === 'bin' ? 'bin' : 'site'"
            />
          </div>
        </template>

        <template #site3d>
          <Site3DChart
            v-if="histResult"
            :result="histResult"
            :param="localSelectedParam"
            :outlier-handling="outlierHandling"
            :range-type="rangeType"
            :reset-epoch="site3dResetEpoch"
          />
          <el-empty v-else description="3D 柱阵数据加载中" />
        </template>

        <!-- 序列分布专属控件（序列列选择器 + 齿轮）：按 Site 拆分 / 点径 / 透明度在齿轮里。
             选择器 2026-10-17 从图体内上提到这里：它原先独占一行 32px，而面板头才是
             一图专属控件的既定位置（直方图柱宽、箱线控件都在这儿）。 -->
        <template #controls-serial>
          <div
            v-if="showSerialColSelector"
            class="serial-col-selector"
          >
            <span class="serial-col-selector__label">序列列</span>
            <el-select
              :model-value="activeSerialCol"
              size="small"
              class="serial-col-selector__select"
              @update:model-value="(v: string) => { serialCol = v }"
            >
              <el-option
                v-for="c in serialDistData?.serial_candidates || []"
                :key="c"
                :label="c"
                :value="c"
              />
            </el-select>
          </div>
          <ChartSettingsPopover
            popper-class="dp-serial-settings-popper"
            testid="serial-settings-btn"
            title="序列分布设置"
          >
            <SerialSettingsForm
              :can-split="canSplit"
              :split-by-site="splitBySite"
              :jitter="jitter"
              :eff-size="effSize"
              :size-auto-hint="sizeAutoHint"
              :eff-opacity-pct="effOpacityPct"
              :opacity-auto-hint="opacityAutoHint"
              @update:split-by-site="(v: boolean) => { splitBySite = v }"
              @update:jitter="(v: boolean) => { jitter = v }"
              @update:point-size="(v: number) => { pointSizeOverride = v }"
              @update:opacity-pct="(v: number) => { opacityOverridePct = v }"
            />
          </ChartSettingsPopover>
        </template>

        <!-- 直方图专属控件（齿轮）：柱宽/柱体重合，图标题栏右上角同屏 -->
        <template #controls-hist>
          <ChartSettingsPopover
            popper-class="dp-hist-settings-popper"
            testid="hist-settings-btn"
            title="直方图设置"
          >
            <HistogramSettingsForm
              v-model:bar-width-percent="barWidthPercent"
              v-model:bar-overlap-percent="barOverlapPercent"
              :bar-width-max="barWidthMax"
            />
          </ChartSettingsPopover>
        </template>

        <!-- 箱线图专属控件：分组方式 + 离群点，随图标题栏同屏（原在左栏，现归箱线图） -->
        <template #controls-box>
          <el-select v-model="groupBy" size="small" style="width: 120px" placeholder="分组方式">
            <el-option
              v-for="opt in groupByOptions"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
          <el-checkbox v-model="showJitter" size="small">离群点</el-checkbox>
        </template>

        <!-- 3D 专属控件：只有「回到默认视角」。视角常量单一来源在 site3dOption.ts -->
        <template #controls-site3d>
          <button
            type="button"
            class="site3d-view-reset"
            title="回到默认视角" aria-label="回到默认视角"
            @click="site3dResetEpoch++"
          ><el-icon aria-hidden="true"><RefreshLeft /></el-icon></button>
        </template>
      </ChartDock>
      <el-empty
        v-else-if="!anyChartVisible && !hasSubsets"
        class="chart-empty"
        description="未选择任何图表，请勾选上方图表显示"
      />
    </template>
  </AnalysisTabLayout>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { Histogram, RefreshLeft, Share } from '@element-plus/icons-vue'
import { useSingleTabStore } from '../../../stores/analysisTabs'
import type { DataFile } from '../../../types'
import { getMaxBarWidthPercent } from '../../../utils/chart-bar'
import ChartConfigPanel from './ChartConfigPanel.vue'
import ChartSettingsPopover from './ChartSettingsPopover.vue'
import HistogramSettingsForm from './HistogramSettingsForm.vue'
import SerialSettingsForm from './SerialSettingsForm.vue'
import DataFilterSection from './DataFilterSection.vue'
import AnalysisFilePicker from './AnalysisFilePicker.vue'
import RangeComparisonTable from './RangeComparisonTable.vue'
import SiteStatsTable from './SiteStatsTable.vue'
import ParamSelector from './ParamSelector.vue'
import StatsSummary from './StatsSummary.vue'
import HistogramChart from './HistogramChart.vue'
import SerialChart from './SerialChart.vue'
import QQPlotChart from './QQPlotChart.vue'
import BoxPlotChart from './BoxPlotChart.vue'
import QQPlotStatsTable from './QQPlotStatsTable.vue'
import BoxPlotStatsTable from './distribution/BoxPlotStatsTable.vue'
import AnalysisTabLayout from './AnalysisTabLayout.vue'
import ChartDock from './ChartDock.vue'
import { useSubsetDockBridge } from '../composables/useSubsetDockBridge'
import { useSubsetPanels } from '../composables/useSubsetPanels'
import { useDockVisibility } from '../composables/useDockVisibility'
import { useViewDataJump } from '../composables/useViewDataJump'
import ErrorBanner from '../../../components/common/ErrorBanner.vue'
import QQPlot from '../../../components/icons/QQPlot.vue'
import BoxPlot from '../../../components/icons/BoxPlot.vue'
import Site3D from '../../../components/icons/Site3D.vue'
import { useHistogram } from '../composables/useHistogram'
import { useSerialDistribution } from '../composables/useSerialDistribution'
import { useSiteStats } from '../composables/useSiteStats'
import { useBoxPlot } from '../composables/useBoxPlot'
import { useQQPlot } from '../composables/useQQPlot'
import { useTabFileParams } from '../composables/useTabFileParams'
import { useSerialChartSettings } from '../composables/useSerialChartSettings'
import { useChartToggles } from '../composables/useChartToggles'
import { useSingleExclusions } from '../composables/useSingleExclusions'
import { toRequestExclusions } from '../exclusionRules'
const Site3DChart = defineAsyncComponent(() => import('./Site3DChart.vue'))

const props = defineProps<{
  /** 文件列表（页面统一拉一次给 4 个 tab；本 tab 自己的选择存在单文件 store） */
  files: DataFile[]
}>()

// Chart configuration state
// 直接取本 tab 子 store 的 ref（storeToRefs），本组件的读写就是 store 的读写。
// 之前这里是 14 个 `ref(analysisStore.x)` 本地快照 + 逐个 watch 回写，
// store→组件方向只有 outlierHandling 补了，于是页头改「敏感度」后
// useHistogram 仍用挂载时快照的 1.5 发请求：界面显示宽松 3.0x，
// 后端却按严格 1.5x 算异常值边界。
const {
  fileId,
  params,
  presetFileId,
  selectedParam: localSelectedParam,
  loading: tabLoading,
  rangeType,
  chartConfig,
  barWidthPercent,
  barOverlapPercent,
  ignoreNoLimit,
  ignoreNoTestValue,
  dataOnlyBin1,
  onlyFailTestItem,
  onlyLowCpk,
  customLow,
  customHigh,
  outlierHandling,
  iqrMultiplier,
  exclusionRules,
  siteOnlyItemFail,
} = storeToRefs(useSingleTabStore())

// 排除规则接线：框选 → 规则、换文件清空（规则本身住 store，见 useSingleExclusions）
const { excludeSelection } = useSingleExclusions(fileId, localSelectedParam, exclusionRules)

// 本 tab 的文件→参数列表（与晶圆图/相关性 tab 互不影响）
useTabFileParams({
  ctx: { fileId, params, loading: tabLoading, selectedParam: localSelectedParam, presetFileId },
  files: computed(() => props.files),
  memoryKey: 'single',
  filters: () => ({
    ignore_no_limit: ignoreNoLimit.value,
    ignore_no_test_value: ignoreNoTestValue.value,
    data_only_bin1: dataOnlyBin1.value,
    only_fail_test_item: onlyFailTestItem.value,
    only_low_cpk: onlyLowCpk.value,
    // 低CPK判定口径跟随异常值处理；短路径保证低CPK关着时不会把它变成重取依赖
    cpk_filtered: onlyLowCpk.value && outlierHandling.value !== 'off',
    iqr_multiplier: iqrMultiplier.value,
    // 参数列表也按排除后的帧算（全排除时快路径 400 empty_exclusions → 列表空 →
    // exclusionsExhausted 空态）。只发白名单字段（`toRequestExclusions` 重建 +
    // 拷贝），别把 store 里的规则对象原样塞进请求体。空数组后端按「未排除」处理。
    exclusions: toRequestExclusions(exclusionRules.value),
  }),
})
// 序列列手动选择（空串 = 自动检测）；多候选文件（Serial_No + Dut_No）由
// 面板头的选择器写入，文件切换时重置回自动检测
const serialCol = ref('')
// 五个图表勾选 + 账号记忆都在 useChartToggles（勾选集 → dock 的 active keys，
// 以及「面板 × 关闭 = 取消对应勾选」的纯逻辑都在那边）
const {
  showHistogram, showSerial, showQQPlot, showBoxPlot, showSite3D,
  activeChartKeys, anyChartVisible, closeChart,
} = useChartToggles()
// 面板头「回到默认视角」图标每点一次 +1，Site3DChart watch 它做合并式 viewControl 复位
const site3dResetEpoch = ref(0)
const subsetPanels = useSubsetPanels()
// 子集面板并入 dock 作为 guest：可与直方图同排拖拽（会话级，不持久化）
useSubsetDockBridge(() => activeChartKeys.value)
// 右键「查看数据」：图表只 emit 选区，深链换算与 router.push 统一在这里接（Task 12）
const { jump: jumpToViewData } = useViewDataJump()

// Composable: Histogram
const {
  histResult,
  statCards,
  rangeTableData,
  histLoading,
  histError,
  histErrorCode,
  excludedRowCount,
  paramLimits,
  loadHistogram,
} = useHistogram(
  () => fileId.value,
  localSelectedParam,
  ignoreNoLimit,
  rangeType,
  customLow,
  customHigh,
  iqrMultiplier,
  outlierHandling,
  ignoreNoTestValue,
  dataOnlyBin1,
  onlyFailTestItem,
  onlyLowCpk,
  chartConfig,
  exclusionRules,
  siteOnlyItemFail,
)

/**
 * 空态判据：规则 > 0、参数列表空、不在加载、有文件 ⇒ 快路径已被全排除（列表 400
 * 后 selectedParam 被清空，直方图那一发走早退分支，`histErrorCode` 一闪即逝）；
 * 或计算那一发真的回了 `empty_exclusions`。两者同属「排除后没有剩余数据」。
 */
const exclusionsExhausted = computed(() =>
  exclusionRules.value.length > 0
  && !params.value.length
  && !tabLoading.value
  && !!fileId.value)
const exclusionsEmptyState = computed(
  () => exclusionsExhausted.value || histErrorCode.value === 'empty_exclusions')

// 柱宽 slider 上限：随系列数 + 重合度联动（N 系列柱组必须 ≤ bin 宽，否则贴限
// 柱体越过 USL 线——回归 limit-line-cross；重合越高柱组越窄、上限越高）
const barWidthMax = computed(() => {
  const sh = histResult.value?.site_histograms
  const keys = sh ? Object.keys(sh) : []
  return getMaxBarWidthPercent(keys.length >= 1 ? keys.length + 1 : 1, barOverlapPercent.value)
})
// 系列数变化时把已超上限的柱宽 clamp（避免 slider 显示 20% 实际 9%）
watch(barWidthMax, (max) => {
  if (barWidthPercent.value > max) barWidthPercent.value = max
})

// Composable: Serial Distribution
const {
  serialDistData,
  serialError,
} = useSerialDistribution(
  () => fileId.value,
  localSelectedParam,
  showSerial,
  chartConfig,
  rangeType,
  params,
  dataOnlyBin1,
  serialCol,
  iqrMultiplier,
  customLow,
  customHigh,
  exclusionRules,
)

// 面板头的序列列选择器：多候选（Serial_No 与 Dut_No 并存等）才出现，
// 显示值 = 显式选择优先，否则回退后端自动检测结果
const showSerialColSelector = computed(
  () => (serialDistData.value?.serial_candidates?.length ?? 0) > 1)
const activeSerialCol = computed(
  () => serialCol.value || serialDistData.value?.serial_col || '')

// 序列图设置（点径/透明度/按 Site 拆分）：状态由本组件持有，齿轮面板与图表共用同一份
const {
  splitBySite,
  pointSizeOverride,
  opacityOverridePct,
  effSize,
  effOpacity,
  effOpacityPct,
  sizeAutoHint,
  opacityAutoHint,
  canSplit,
  jitter,
} = useSerialChartSettings(serialDistData)

// Composable: Site Stats（纯派生自直方图响应，不再有独立请求）
const { siteStats, siteStatsError, siteStatsOnlyItemFail } = useSiteStats(histResult)

// Composable: BoxPlot（showBoxPlot 来自 useChartToggles）
const showJitter = ref(false)
const groupBy = ref('site')
const groupByOptions = [
  { label: '按 Site 分组', value: 'site' },
  { label: '按 Bin 分组', value: 'bin' },
  { label: '不分组', value: '' },
]
const {
  boxPlotData,
  boxPlotError,
  loading: boxPlotLoading,
} = useBoxPlot(
  () => fileId.value,
  localSelectedParam,
  groupBy,
  showBoxPlot,
  dataOnlyBin1,
  iqrMultiplier,
  exclusionRules,
)
const currentBoxPlotData = computed(() => {
  if (!boxPlotData.value || !localSelectedParam.value) return null
  const paramData = boxPlotData.value[localSelectedParam.value]
  if (!paramData) return null
  return { ...paramData, param: localSelectedParam.value }
})

// Composable: QQ Plot（showQQPlot / showSite3D 来自 useChartToggles）
const {
  qqLoading,
  qqResult,
  qqError,
} = useQQPlot(
  () => fileId.value,
  localSelectedParam,
  showQQPlot,
  dataOnlyBin1,
  iqrMultiplier,
  exclusionRules,
)

// ========== Chart dock（可停靠拼格布局）==========
// 勾选 key 列表与「× 关闭」都在 useChartToggles（顺序即 ChartDock 的 reconcile 依据）；
// dock 显隐（含子集 guest 与「直方图未加载先不挂」两条）在 useDockVisibility。
const { hasSubsets, dockVisible } = useDockVisibility({ anyChartVisible, showHistogram, histResult })

// ========== Store sync ==========
// 无：图表配置全部经 storeToRefs 直接读写 store（见上方 state 声明），
// 不再需要「本地快照 + watch 回写」这层胶水。

// ========== Cross-composable orchestration ==========
// （site_stats 的两个 watch 已删）站点表现在是 histResult 的派生值，改 range_type
// 或切参数都由 useHistogram 内部那一条 watch 触发同一个请求；后端把 CL 口径收敛成
// 单一来源 range_limits.site_table_limits（2026-09-05 审查 契约#4 → 2026-10-17 合并）。

// （watch(histResult) 联动已删）切参数/改敏感度时 QQ 图与序列分布各发两次
// 相同请求：useQQPlot/useSerialDistribution 内部已有同触发的 watch（参数、
// 敏感度、bin1、模式），histResult 落地后再发的那次纯属重复——三个端点都
// 是后端重计算接口（2026-09-05 审查 L1/3.8）。

// 换文件时本 tab 的参数由 useTabFileParams 重新校验/回退首项（它拉新列表时
// 已把不在列表里的旧参数丢掉）；序列列选择是文件局部的配置，必须重置回自动检测
watch(fileId, () => {
  serialCol.value = ''
})

// ========== Param navigation ==========
// ◀上一个/下一个▶ 的推进逻辑**只在 ParamSelector.onPrev/onNext 里有一份**。
// 这里此前还有一份同逻辑的 prevParam/nextParam，并通过 @prev/@next 接上——
// 而子组件在同一次点击里既 emit 了 `update:selectedParam`（已经改过参数）
// 又 emit 了 `prev`/`next`（父组件再改一次）⇒ **点一次跳两项**，在 1,702 个
// 测试项的文件上等于每次浏览都漏掉一项。删掉父组件这份副本。
</script>

<style scoped src="../singleParamTabControls.css"></style>
<style scoped>
/* 冻结行（AnalysisTabLayout #toolbar）：文件选择 + 参数选择 + 图表勾选。
   行本身由 .dp-analysis-toolbar 提供 flex/间距/底色，这里只负责占满与换行。 */
.control-panel__main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}
.control-panel__main > .dp-analysis-filepicker {
  flex: 1;
  min-width: 240px;
}
.chart-toggles {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}
/* 数据口径行（AnalysisTabLayout #toolbar-2，随内容滚动） */
.control-panel__filters {
  flex: 1;
  min-width: 0;
}
/* dock 布局接管图表区的高度/宽度/排列；这里仅保留被 slot 注入的两处样式 */
/* 全部图表取消勾选时的占位 */
.chart-empty {
  margin-top: 40px;
}
/* 序列无列等错误提示：作为 ChartPanel 网格单元，贴顶不铺满 */
.serial-error-alert {
  align-self: start;
  margin: 16px;
  height: auto;
}
</style>
