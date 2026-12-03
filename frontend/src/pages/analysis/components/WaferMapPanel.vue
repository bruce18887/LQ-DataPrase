<template>
  <div>
    <!-- 顶部 toolbar 盒：文件选择行（与单文件/相关性同位）。
         晶圆图不吃任何筛选（wafer_map 不读筛选字段），故无筛选行。 -->
    <div class="dp-analysis-toolbar wafer-toolbar">
      <AnalysisFilePicker
        v-model="fileId"
        :files="files"
        scope="wafer"
        :loading="listLoading"
      />
      <span class="wafer-note">
        本图按全部 die 的 Pass/Fail 判定，数据筛选不影响本图；
        可选参数取自直方图的测试项列表。
      </span>
    </div>

    <!-- 控制工具条：着色 4 档 + 边界/分区开关 + 高度 + 加载（预览稿形态） -->
    <div class="wafer-controls">
      <span class="ctl-label">着色</span>
      <el-radio-group
        v-model="localColorBy"
        data-wafer-color
        size="small"
        @change="onLoad"
      >
        <el-radio-button value="result">判定结果</el-radio-button>
        <el-radio-button value="site">Site</el-radio-button>
        <el-radio-button value="bin">Bin</el-radio-button>
        <el-radio-button value="param">参数值</el-radio-button>
      </el-radio-group>
      <el-checkbox v-model="localShowEdge" @change="onReRender">边界圆+Notch</el-checkbox>
      <el-checkbox v-model="localZoneMode" @change="onReRender">分区模式</el-checkbox>
      <span class="ctl-spacer" />
      <span class="ctl-label">高度</span>
      <input v-model.number="localHeight" type="range" class="height-range" min="400" max="900" step="50" />
      <span class="height-val">{{ localHeight }}</span>
      <el-button type="primary" @click="onLoad" :loading="waferLoading">加载晶圆图</el-button>
      <el-button :disabled="!fileId || exportExporting" @click="openExportDialog">导出 Excel</el-button>
      <span v-if="exportExporting" class="export-inline" data-wafer-export-progress>
        {{ exportPhase === 'pending' && exportQueue > 0
          ? `排队中 · 前面 ${exportQueue} 个`
          : `导出中 ${exportProgress}%` }}
      </span>
    </div>

    <!-- 缺坐标列等错误：展示提示而非静默空白 -->
    <el-alert
      v-if="waferError"
      :title="waferError"
      type="error"
      show-icon
      :closable="false"
      class="wafer-error-alert"
      style="margin-bottom: 12px"
    />
    <ErrorBanner
      v-if="zonalError"
      :message="zonalError"
      title="分区良率加载失败"
      @retry="fetchZonalYield"
    />

    <div class="wafer-body">
      <!-- 左栏 25%：两张常驻统计表 -->
      <div class="wafer-left">
        <WaferStatTables
          :zones="zonalData?.zones ?? []"
          :zone-error="zonalError"
          :stats="waferData?.stats ?? null"
          :x-col="waferData?.x_col"
          :y-col="waferData?.y_col"
          :die-size="waferData?.wafer?.die_size ?? null"
        />
      </div>

      <!-- 右栏 75%：晶圆图卡 + 自动结论条 -->
      <div class="wafer-right">
        <el-card body-style="padding: 8px">
          <WaferFileMeta v-if="fileMetaView" :meta="fileMetaView" />
          <div ref="chartRef" :style="{ height: localHeight + 'px' }" />
          <div v-if="paramFallbackNote" class="wafer-fallback-note">{{ paramFallbackNote }}</div>
        </el-card>
        <!-- CP 重测去重提示：仅 dedupe.applied 时渲染，非 CP 文件/旧后端无此节点 -->
        <div v-if="dedupeNote" class="wafer-dedupe-note" data-wafer-dedupe-note>{{ dedupeNote }}</div>
        <div v-if="conclusion" class="wafer-conclusion" data-wafer-conclusion>{{ conclusion }}</div>
      </div>
    </div>

    <el-dialog v-model="exportDialog" title="导出晶圆图 Excel" width="520px" append-to-body>
      <div class="export-dialog-hint">
        可多选；只导出含 X/Y 坐标的文件，其余文件自动跳过。
        产物为一本 Summary 汇总（每片一行）+ 每片一张网格页（格内写 BIN 号并着色）。
      </div>
      <el-select-v2
        v-model="exportFileIds"
        :options="exportFileOptions"
        multiple
        filterable
        collapse-tags
        collapse-tags-tooltip
        placeholder="选择要导出的晶圆文件"
        style="width: 100%"
        data-wafer-export-files
      />
      <div class="export-dialog-count">已选 {{ exportFileIds.length }} 片</div>
      <template #footer>
        <el-button :disabled="exportExporting" @click="exportDialog = false">取消</el-button>
        <el-button type="primary" :loading="exportExporting"
          :disabled="!exportFileIds.length" @click="runExport">
          开始导出
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useWaferTabStore } from '../../../stores/analysisTabs'
import type { DataFile } from '../../../types'
import { useChart } from '../../../composables/useChart'
import { useTabFileParams } from '../composables/useTabFileParams'
import { useEChartsTheme } from '../../../utils/echarts-theme'
import { formatError } from '../../../utils/error'
import { formatDedupeNote } from '../../../utils/dedupe'
import { extractWaferFileMeta, type WaferFileMetaInfo } from '../../../utils/wafer-meta'
import { fileDisplayName } from '../../../utils/fileName'
import { analysisApi } from '../../../api/analysis'
import { datafilesApi } from '../../../api/datafiles'
import AnalysisFilePicker from './AnalysisFilePicker.vue'
import ErrorBanner from '../../../components/common/ErrorBanner.vue'
import WaferFileMeta from './WaferFileMeta.vue'
import WaferStatTables from './WaferStatTables.vue'
import { minMax } from '../../../utils/minmax'
import { useJobExport } from '../../../composables/useJobExport'
import {
  buildWaferOption, computeDieBaseSize, diePixelSize, dieSeriesPatch,
  shouldPatchDieSeries, shouldShowBinLabels, zoomScaleFromWindow,
  type WaferZoomWindow,
} from '../composables/wafer-option'

const props = defineProps<{ files: DataFile[] }>()
const { colors, isDark } = useEChartsTheme()

// 文件与参数列表是本 tab 自己的（`wafer_map` 不读任何筛选字段，且
// `data_only_bin1` 会把 fail die 全抹掉 → 拉参数列表时不带开关）
const { fileId, params, loading: listLoading } = storeToRefs(useWaferTabStore())
useTabFileParams({
  ctx: { fileId, params, loading: listLoading },
  files: computed(() => props.files),
  memoryKey: 'wafer',
})

// 判定参数可选：不入 store，换文件/换列表后若已不在候选集里就回到「无」
const localParam = ref('')
watch(params, (list) => {
  if (localParam.value && !list.includes(localParam.value)) localParam.value = ''
})
const localColorBy = ref('result')
const localZoneMode = ref(false)
const localHeight = ref(550)
const localShowEdge = ref(true)
const zonalData = ref<any>(null)
const zonalError = ref('')

// ── 多片导出 Excel（作业化：提交 → 轮询 → 下载，与批量图表同一条通路）──
const exportDialog = ref(false)
const exportFileIds = ref<number[]>([])
const exportFileOptions = computed(() =>
  props.files.map((f) => ({ value: f.id, label: fileDisplayName(f) })))
const {
  exporting: exportExporting,
  progress: exportProgress,
  phase: exportPhase,
  queuePosition: exportQueue,
  run: runExportJob,
} = useJobExport()

function openExportDialog() {
  exportFileIds.value = fileId.value ? [fileId.value] : []
  exportDialog.value = true
}

async function runExport() {
  if (!exportFileIds.value.length) return
  const res = await runExportJob('export_wafer_maps', {
    file_ids: [...exportFileIds.value],
  })
  if (res.ok) exportDialog.value = false
}

// 晶圆图数据（此前挂在 AnalysisPage 上，随文件选择一起下放到本 tab）
const waferData = ref<any>(null)
const waferError = ref<string | null>(null)
const waferLoading = ref(false)

// 图表上方的文件信息条：显示名(回退文件名)/测试日期/测试总时间/程序名/Lot/操作员。
// 详情接口才有 metadata；列表项先垫底（文件名/程序名），详情回来覆盖。
// display_name 在组件边界补进 meta：wafer-meta 的投影只取固定字段，不改它的类型。
type FileMetaView = WaferFileMetaInfo & { display_name?: string }
const fileMeta = ref<FileMetaView | null>(null)
let fileMetaFileId: number | null = null
let fileMetaLoadSeq = 0

/** 列表项/头投影 → 信息条：投影字段 + 显示名（header_meta 与 options 行都带 display_name） */
function toFileMeta(
  file: { filename?: string; display_name?: string } | null | undefined,
): FileMetaView {
  return { ...extractWaferFileMeta(file), display_name: file?.display_name }
}

async function loadFileMeta() {
  const id = fileId.value
  if (!id) {
    fileMeta.value = null
    return
  }
  if (fileMetaFileId === id && fileMeta.value) return
  const mySeq = ++fileMetaLoadSeq
  fileMeta.value = toFileMeta(props.files.find((f) => f.id === id))
  try {
    const { data } = await datafilesApi.getHeaderMeta(id)
    if (mySeq !== fileMetaLoadSeq || fileId.value !== id) return
    fileMeta.value = toFileMeta(data)
    fileMetaFileId = id
  } catch {
    // 详情失败保留列表垫底；信息条缺席不阻断图表
  }
}

// 信息条显示名取当前列表值（改名后 keep-alive 回来列表已刷新），缓存只管其它字段。
const fileMetaView = computed<FileMetaView | null>(() => {
  const meta = fileMeta.value
  const listFile = props.files.find((f) => f.id === fileId.value)
  return meta && listFile ? { ...meta, display_name: listFile.display_name ?? meta.display_name } : meta
})

// 「参数值」着色降级注记（value 全空或未选参数时给图内提示，不弹横幅）
const paramFallbackNote = ref('')

// 坐标去重提示（CP 重测记录按 X/Y 取最新一次）：仅 applied 时非空，
// 非 CP 文件/旧后端缺字段 → 空串不渲染，行为保持原样
const dedupeNote = computed(() => formatDedupeNote(waferData.value?.dedupe))

// 缺坐标列等错误走 axios 抛错路径（后端 400），不再静默空白。
// 两条数据通道各自维护「最新请求」序号：裸 await 无守卫时，切文件/快速连点
// 后在途旧响应会把旧文件的晶圆图/分区数据写回（2026-09-05 审查 M2）；
// waferLoading 由最新请求独占管理，先完成的一方不再熄灭在途方的加载态。
// loadWafer 写 waferData；fetchZonalYield 写 zonalData，是独立通道，单独
// 计数（不能与晶圆图互斥）。
let waferLoadSeq = 0
let zonalLoadSeq = 0

async function loadWafer() {
  if (!fileId.value) return
  const mySeq = ++waferLoadSeq
  const reqFileId = fileId.value
  waferLoading.value = true
  try {
    const payload: any = { file_id: reqFileId, color_by: localColorBy.value }
    if (localParam.value) payload.param = localParam.value
    const { data } = await analysisApi.postWaferMap(payload)
    if (mySeq !== waferLoadSeq || fileId.value !== reqFileId) return
    if (data.error) {
      // 防御旧后端 200 错误载荷
      waferError.value = formatError({ response: { data } })
    } else {
      waferData.value = data
      waferError.value = null
    }
  } catch (e) {
    if (mySeq !== waferLoadSeq) return
    waferError.value = formatError(e)
  } finally {
    if (mySeq === waferLoadSeq) waferLoading.value = false
  }
}

// 换文件后旧数据不再属于当前选择，直接清掉防止误读；缩放窗口属于上一份坐标，一并复位
watch(fileId, () => {
  waferData.value = null
  waferError.value = null
  zonalData.value = null
  fileMeta.value = null
  fileMetaFileId = null
  fileMetaLoadSeq++
  resetZoom()
})

/* 「参数值」着色的归一区间（双口径自适应，spec 2026-09-08 §后端改动）：
   有真规格限 → LSL→USL；无/退化 → 数据 min→max；全同值 → null 走降级 */
const paramScale = computed(() => {
  const d = waferData.value
  if (!d) return null
  const vals: number[] = (d.points || [])
    .map((p: any) => p.value)
    .filter((v: any) => typeof v === 'number' && Number.isFinite(v))
  if (!vals.length) return null
  let lo: number | null = d.spec_low ?? null
  let hi: number | null = d.spec_high ?? null
  const bySpec = lo != null && hi != null && hi > lo
  if (!bySpec) {
    // 不能展开传参：vals 是整片晶圆的逐 die 值，本仓 minmax.ts 记实测约 11 万元素即抛
    // RangeError（同教训在 QQPlotChart.vue:98 已修过一处），这里单趟取 min/max。
    const [mn, mx] = minMax(vals)
    lo = mn
    hi = mx
    if (hi <= lo) return null
  }
  const label = bySpec
    ? '按规格限 LSL→USL 归一'
    : (d.spec_low != null || d.spec_high != null ? '按数据范围归一（规格限退化）' : '按数据范围归一（该参数无规格限）')
  return { lo: lo as number, hi: hi as number, label }
})

/* 自动结论条（预览稿口径）：三区都有数据才出结论；<0.5pp 判无径向梯度 */
const conclusion = computed(() => {
  const zones = zonalData.value?.zones
  if (!zones?.length || zones.length !== 3) return ''
  const yields = zones.map((z: any) => z.yield)
  if (yields.some((y: any) => y == null || !Number.isFinite(y))) return ''
  const lo = Math.min(...yields)
  const hi = Math.max(...yields)
  const span = hi - lo
  const spanText = `三环带良率 ${lo.toFixed(1)}% ~ ${hi.toFixed(1)}%，极差 ${span.toFixed(1)} 个百分点`
  return span < 0.5
    ? `${spanText} → 无径向梯度，失效集中在特定 Site/Bin 分裂（可切单文件 tab 看 Site 分层）。`
    : `${spanText} → 存在径向梯度，可按环带下钻。`
})

async function fetchZonalYield() {
  if (!fileId.value) return
  const mySeq = ++zonalLoadSeq
  const reqFileId = fileId.value
  const reqParam = localParam.value
  zonalError.value = ''
  try {
    const { data } = await analysisApi.getZonalYield(reqFileId, reqParam || undefined)
    if (mySeq !== zonalLoadSeq || fileId.value !== reqFileId || localParam.value !== reqParam) return
    zonalData.value = data
  } catch (e) {
    if (mySeq !== zonalLoadSeq) return
    zonalError.value = formatError(e, '分区良率加载失败')
    zonalData.value = null
  }
}

/* 左栏分区表是常驻的：选文件/换判定参数/有着色变化后都重拉一次
   （原来只在勾选分区模式时发请求） */
function onLoad() {
  loadWafer()
  fetchZonalYield()
  loadFileMeta()
}
function onReRender() { /* triggers watch via ref change */ }

/* 晶圆图恒用 canvas：小晶圆（<5000 点）若走 SVG，拖动/缩放的逐帧补丁会重排
   上千个 DOM 节点，且开着的动画每次合并都重播尺寸过渡（卡顿 + 闪烁）。
   也不开 scatter 的 large 模式 —— large 下 symbolSize 固定且不支持 label，
   而本图要求「缩放后 die 同步放大 + 方块中央写 Bin 号」（2026-11-27）。 */

/* 缩放状态：纯 inside dataZoom（slider 条已移除）。die 基准尺寸 × 缩放倍数
   在 datazoom 事件里合并回 series，不重建数据（上万点时整份 setOption 太重）。 */
const zoomWindow = reactive<WaferZoomWindow>({ xStart: 0, xEnd: 100, yStart: 0, yEnd: 100 })
const zoomScale = ref(1)
const dieBase = computed(() => computeDieBaseSize(waferData.value?.wafer, waferData.value?.points ?? []))
const diePx = computed(() => diePixelSize(dieBase.value, zoomScale.value))
const showBinLabels = computed(() => shouldShowBinLabels(diePx.value))
let dieSeriesIds: string[] = []
let zoomRaf: number | null = null
// 上一次真正写进 series 的尺寸/标注状态（buildOption 与补丁共用），用于丢弃
// 平移与亚像素抖动产生的无变化 setOption。
let lastPatchPx = 0
let lastPatchShowLabels = false

function resetZoom() {
  zoomWindow.xStart = 0
  zoomWindow.xEnd = 100
  zoomWindow.yStart = 0
  zoomWindow.yEnd = 100
  zoomScale.value = 1
}

function applyZoomPatch(px: number, showLabels: boolean) {
  const chart = chartInstance.value
  if (!chart || !dieSeriesIds.length) return
  chart.setOption({
    series: dieSeriesPatch(dieSeriesIds, px, showLabels),
  } as any)
  lastPatchPx = px
  lastPatchShowLabels = showLabels
}

function scheduleZoomPatch() {
  const px = diePx.value
  const showLabels = showBinLabels.value
  if (!shouldPatchDieSeries(lastPatchPx, lastPatchShowLabels, px, showLabels)) return
  if (zoomRaf != null) return
  zoomRaf = requestAnimationFrame(() => {
    zoomRaf = null
    applyZoomPatch(diePx.value, showBinLabels.value)
  })
}

function onDataZoom(ev: any) {
  let touched = false
  const batches = Array.isArray(ev?.batch) ? ev.batch : [ev]
  for (const b of batches) {
    const id = b?.dataZoomId ?? b?.id
    if (id === 'wafer-zoom-x') {
      if (typeof b.start === 'number') zoomWindow.xStart = b.start
      if (typeof b.end === 'number') zoomWindow.xEnd = b.end
      touched = true
    } else if (id === 'wafer-zoom-y') {
      if (typeof b.start === 'number') zoomWindow.yStart = b.start
      if (typeof b.end === 'number') zoomWindow.yEnd = b.end
      touched = true
    }
  }
  if (!touched) {
    // toolbox 还原等动作的 batch 可能不带 id：低频兜底读一次 option
    const dz = (chartInstance.value?.getOption?.() as any)?.dataZoom ?? []
    for (const d of dz) {
      if (d.id === 'wafer-zoom-x') {
        zoomWindow.xStart = d.start ?? 0
        zoomWindow.xEnd = d.end ?? 100
        touched = true
      } else if (d.id === 'wafer-zoom-y') {
        zoomWindow.yStart = d.start ?? 0
        zoomWindow.yEnd = d.end ?? 100
        touched = true
      }
    }
  }
  if (!touched) return
  zoomScale.value = zoomScaleFromWindow(zoomWindow)
  scheduleZoomPatch()
}

function buildOption() {
  if (!waferData.value) return {}
  const res = buildWaferOption({
    data: waferData.value,
    colorBy: localColorBy.value,
    zoneMode: localZoneMode.value,
    showEdge: localShowEdge.value,
    isDark: isDark.value,
    paramScale: paramScale.value,
    param: localParam.value,
    colors: colors.value,
    zoom: { ...zoomWindow },
    diePx: diePx.value,
    showBinLabels: showBinLabels.value,
  })
  paramFallbackNote.value = res.note
  dieSeriesIds = res.dieSeriesIds
  lastPatchPx = diePx.value
  lastPatchShowLabels = showBinLabels.value
  return res.option
}

const { chartRef, chartInstance } = useChart(
  buildOption,
  [waferData, localShowEdge, localColorBy, localZoneMode],
  'chartRef',
  () => 'canvas',
)

watch(chartInstance, (chart) => {
  if (!chart) return
  chart.off('datazoom')
  chart.on('datazoom', onDataZoom)
})

onUnmounted(() => {
  if (zoomRaf != null) cancelAnimationFrame(zoomRaf)
})

void chartRef // bound to <div ref="chartRef"> in template
</script>

<style scoped>
/* 晶圆图 toolbar 盒：选择器定宽，说明文字占余宽换行 */
.wafer-toolbar {
  flex-wrap: wrap;
}
.wafer-toolbar > .dp-analysis-filepicker {
  flex: 0 0 360px;
  min-width: 240px;
}

/* 晶圆图不吃数据筛选的例外说明（与左栏筛选区同屏时防用户误以为会影响本图） */
.wafer-note {
  font-size: var(--p-fs-dense);
  /* 同 DataFilterSection 的提示文字：浅色下 --text-3 在白底仅 2.54:1 */
  color: var(--text-2);
  line-height: 1.5;
}

/* 控制工具条（预览稿 .toolbar 形态） */
.wafer-controls {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  margin: 12px 0;
  padding: 8px 12px;
  background: var(--bg-3);
  border: 1px solid var(--border-2);
  border-radius: 6px;
}
.ctl-label {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  font-weight: 500;
  white-space: nowrap;
}
.ctl-spacer {
  flex: 1;
}
.height-range {
  width: 120px;
  accent-color: var(--brand);
}
.height-val {
  font-size: var(--p-fs-micro);
  color: var(--text);
  font-weight: 600;
  font-family: var(--font-mono);
  min-width: 28px;
}

/* 左 25% / 右 75% 分栏（对齐预览稿 .row .col-l/.col-r） */
.wafer-body {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.wafer-left {
  flex: 0 0 25%;
  min-width: 0;
}
.wafer-right {
  flex: 1 1 75%;
  min-width: 0;
}
.wafer-left > :deep(.wafer-stat-tables) {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 自动结论条（预览稿 .diag 形态） */
.wafer-conclusion {
  margin-top: 10px;
  padding: 6px 10px;
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  border-left: 3px solid var(--info);
  background: color-mix(in srgb, var(--info) 9%, transparent);
  border-radius: 0 4px 4px 0;
}
.wafer-fallback-note {
  margin-top: 6px;
  padding: 4px 10px;
  font-size: var(--p-fs-micro);
  color: var(--warn-2, var(--warn));
  text-align: center;
}

/* 坐标去重提示：图表卡下方一行，只用 token（dark/light 双主题生效） */
.wafer-dedupe-note {
  margin-top: 6px;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}

/* 导出作业态（排队/进度）：与批量图表的 chip 同风格，只用 token 双主题生效 */
.export-inline {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  font-family: var(--font-mono);
  white-space: nowrap;
}
.export-dialog-hint {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  line-height: 1.6;
  margin-bottom: 10px;
}
.export-dialog-count {
  margin-top: 8px;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  text-align: right;
}
</style>
