<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import MockFrame from './MockFrame.vue'
import { BT_DATA } from '../data'
import { toast } from '../useUi'

type DemoFile = [string, number, number, string, string]
type DemoPhase = { files: DemoFile[]; rows: number; pass: number }
type DemoBatch = { name: string; phases: Record<string, DemoPhase> }
type PhaseRow = {
  key: string; stage: string; file: DemoFile; rows: number; pass: number; index: number
}

const batches = BT_DATA as unknown as DemoBatch[]
const batch = ref(0)
const stage = ref('')
const loadedBatch = ref<number | null>(null)
const loading = ref(false)
const exporting = ref(false)
const updated = ref('')
const binPhase = ref('')
/** 阶段下拉的「全部合计」哨兵值：跨当前范围内全部文件合计（与真实页面同口径）。 */
const TOTAL_BIN = '__total__'
const qaOpen = ref(false)
const openStages = reactive<Record<string, boolean>>({})
const openFiles = reactive<Record<string, boolean>>({})
let loadTimer: ReturnType<typeof setTimeout> | null = null
let exportTimer: ReturnType<typeof setTimeout> | null = null

const current = computed(() => batches[batch.value])
const loaded = computed(() => loadedBatch.value === batch.value)
const stages = computed(() => Object.keys(current.value.phases)
  .filter((name) => current.value.phases[name].files.length > 0))
const rows = computed<PhaseRow[]>(() => stages.value.flatMap((name) =>
  current.value.phases[name].files.map((file, index) => ({
    key: `${name}:${index}`, stage: name, file, index,
    rows: Number(file[1]), pass: Number(file[2]),
  }))))
const visibleRows = computed(() => rows.value.filter((row) => !stage.value || row.stage === stage.value))
const isTotalBin = computed(() => binPhase.value === TOTAL_BIN)
/** 合计口径的伪文件行：数量取当前范围各文件之和，供四个子区复用同一套聚合函数。 */
const totalBinRow = computed<PhaseRow | null>(() => {
  const list = visibleRows.value
  if (!list.length) return null
  const totalRows = list.reduce((sum, row) => sum + row.rows, 0)
  const totalPass = list.reduce((sum, row) => sum + row.pass, 0)
  return { key: TOTAL_BIN, stage: '全部合计', file: ['', totalRows, totalPass, '', ''], rows: totalRows, pass: totalPass, index: 0 }
})
const selectedBin = computed(() => isTotalBin.value
  ? totalBinRow.value
  : visibleRows.value.find((row) => row.key === binPhase.value) || null)
const selectedBinLabel = computed(() => isTotalBin.value ? '全部合计' : selectedBin.value?.stage || '')

watch(visibleRows, (list) => {
  const legal = new Set([TOTAL_BIN, ...list.map((row) => row.key)])
  if (!legal.has(binPhase.value)) binPhase.value = list.length ? TOTAL_BIN : ''
}, { immediate: true })

const allSummary = computed(() => stages.value.map((name) => {
  const phase = current.value.phases[name]
  return {
    name, files: phase.files.length, rows: phase.rows, pass: phase.pass,
    fail: phase.rows - phase.pass,
    yield: phase.rows ? phase.pass / phase.rows * 100 : 0,
  }
}))
const summary = computed(() => allSummary.value.filter((item) => !stage.value || item.name === stage.value))

const kpi = computed(() => {
  if (stage.value) {
    const item = summary.value[0]
    return { input: item?.rows || 0, pass: item?.pass || 0, fail: item?.fail || 0, yield: item?.yield || 0, single: true }
  }
  const input = rows.value.filter((row) => row.stage.startsWith('FT') || row.stage.startsWith('CP') || row.stage === '2D3D')
    .reduce((sum, row) => sum + row.rows, 0)
  const pass = rows.value.reduce((sum, row) => sum + row.pass, 0)
  const total = rows.value.reduce((sum, row) => sum + row.rows, 0)
  const yieldPass = rows.value.filter((row) => row.stage.startsWith('CP') || row.stage.startsWith('FT') || row.stage.startsWith('RT') || row.stage === '2D3D')
    .reduce((sum, row) => sum + row.pass, 0)
  const denominator = input || total
  return { input, pass, fail: total - pass, yield: denominator ? yieldPass / denominator * 100 : 0, single: false }
})

const qa = computed(() => {
  const qa1 = rows.value.find((row) => row.stage === 'QA1')
  const qaRows = rows.value.filter((row) => row.stage.startsWith('QA'))
  if (!qa1 || !qaRows.length) return null
  const actual = qaRows.reduce((sum, row) => sum + row.pass, 0)
  return { expected: qa1.rows, actual, diff: actual - qa1.rows, names: qaRows.map((row) => row.stage).join('、') }
})
const qaVisible = computed(() => loaded.value && (!stage.value || stage.value === 'FT') && !!qa.value)

function allocate(total: number, weights: number[]) {
  const sum = weights.reduce((acc, value) => acc + value, 0)
  const values = weights.map((weight) => sum ? Math.floor(total * weight / sum) : 0)
  values[values.length - 1] += total - values.reduce((acc, value) => acc + value, 0)
  return values
}
function siteRows(row: PhaseRow) {
  const base = Math.floor(row.rows / 4)
  const totals = [base, base, base, row.rows - base * 3]
  const passes = allocate(row.pass, totals)
  return totals.map((total, index) => ({ total, pass: passes[index], yield: total ? passes[index] / total * 100 : 0 }))
}
function uph(row: PhaseRow) {
  const avg = 2.4 + row.index * 0.08
  const seconds = row.rows * avg / 4
  return { avg, seconds, uph: seconds ? row.rows / seconds * 3600 : 0 }
}
function metadata(row: PhaseRow) {
  const timing = uph(row)
  return [
    ['完整文件名', row.file[0]], ['测试程序', row.file[3]], ['Lot ID', `DEMO_LOT_${batch.value + 1}`],
    ['开始时间', `${row.file[4]} 08:30:00`], ['结束时间', `${row.file[4]} 09:10:00`],
    ['操作员', 'DEMO_OP'], ['工站', `ST-${row.index + 1}`], ['Device', 'DEMO_DEVICE'],
    ['Tester', 'CTA8290D'], ['总测试时间', `${timing.seconds.toFixed(1)} s`], ['Handler', `DEMO_HANDLER_${row.index + 1}`],
  ]
}

const selectedSites = computed(() => selectedBin.value ? siteRows(selectedBin.value) : [])
const bins = computed(() => {
  const row = selectedBin.value
  if (!row) return []
  const sites = siteRows(row)
  const fails = sites.map((site) => site.total - site.pass)
  const failTotal = row.rows - row.pass
  const values = [Math.round(failTotal * 0.45), Math.round(failTotal * 0.35)]
  values.push(failTotal - values[0] - values[1])
  const failSites = values.map((value) => allocate(value, fails))
  return [
    { name: 'Bin 1', value: row.pass, sites: sites.map((site) => site.pass), pass: true },
    ...values.map((value, index) => ({ name: `Bin ${index + 2}`, value, sites: failSites[index], pass: false })),
  ]
})
const maxBin = computed(() => Math.max(1, ...bins.value.map((bin) => bin.value)))
const maxRows = computed(() => Math.max(1, ...visibleRows.value.map((row) => row.rows)))
const trendPoints = computed(() => visibleRows.value.map((row, index) => {
  const x = visibleRows.value.length === 1 ? 300 : index * 600 / (visibleRows.value.length - 1)
  const y = 110 - (row.rows ? row.pass / row.rows * 100 : 0)
  return `${x},${y}`
}).join(' '))

function selectBatch() {
  if (loadTimer) clearTimeout(loadTimer)
  if (exportTimer) clearTimeout(exportTimer)
  loading.value = false
  exporting.value = false
  loadedBatch.value = null
  stage.value = ''
  updated.value = ''
  qaOpen.value = false
  Object.keys(openStages).forEach((key) => { openStages[key] = false })
  Object.keys(openFiles).forEach((key) => { openFiles[key] = false })
}
function load() {
  if (!current.value || loading.value) return
  loading.value = true
  loadTimer = setTimeout(() => {
    loadedBatch.value = batch.value
    updated.value = '10:42:18'
    loading.value = false
    toast('报表已加载（演示）· 选择阶段可收敛当前视图')
  }, 320)
}
function exportHtml() {
  if (!loaded.value || exporting.value) return
  exporting.value = true
  exportTimer = setTimeout(() => {
    exporting.value = false
    toast('HTML 整批导出（演示）· 不受当前阶段筛选影响')
  }, 320)
}
function exportExcel() {
  toast('导出 Excel：按批次真实文件生成并下载（演示）')
}
function pct(value: number) { return value.toFixed(2) }
function rowYield(row: PhaseRow) { return row.rows ? row.pass / row.rows * 100 : 0 }
function toggleStage(name: string) { openStages[name] = !openStages[name] }
function toggleFile(key: string) { openFiles[key] = !openFiles[key] }
onBeforeUnmount(() => {
  if (loadTimer) clearTimeout(loadTimer)
  if (exportTimer) clearTimeout(exportTimer)
})
</script>

<template>
  <MockFrame title="仪表板 · 批次良率">
    <div class="m-toolbar batch-head">
      <select v-model="batch" class="m-select batch-select" aria-label="选择物理批次" @change="selectBatch">
        <option v-for="(item, index) in batches" :key="item.name" :value="index">{{ item.name }}（{{ Object.values(item.phases).reduce((n, p) => n + p.files.length, 0) }} 文件）</option>
      </select>
      <button class="m-btn pri" :disabled="loading" @click="load">{{ loading ? '加载中…' : '加载批次报表' }}</button>
      <span class="grow"></span>
      <template v-if="loaded">
        <button class="m-btn" :disabled="exporting" @click="exportExcel">导出 Excel</button>
        <button class="m-btn" :disabled="exporting" @click="exportHtml">{{ exporting ? '导出中…' : '导出 HTML' }}</button>
      </template>
    </div>
    <div class="batch-meta">{{ loaded ? `${rows.length} 个文件 · 更新: ${updated}` : '文件数 - · 尚未加载' }}</div>

    <div v-if="!loaded" class="empty-state">
      <b>{{ loading ? '正在加载批次报表…' : '选择批次并加载数据' }}</b>
      <span>选择批次不会自动加载；导出按钮仅在有数据时显示。</span>
    </div>

    <template v-else>
      <div class="stage-bar" aria-label="阶段单选">
        <button class="chipx" :class="{ on: !stage }" :aria-pressed="!stage" @click="stage = ''">全部</button>
        <button v-for="item in allSummary" :key="item.name" class="chipx" :class="{ on: stage === item.name }" :aria-pressed="stage === item.name" :title="`${item.name}: ${item.pass}/${item.rows}`" @click="stage = stage === item.name ? '' : item.name">
          {{ item.name }} · {{ pct(item.yield) }}% · {{ item.rows }}
        </button>
      </div>

      <button v-if="qaVisible" class="qa-banner" :class="qa && qa.diff === 0 ? 'ok' : 'warn'" @click="qaOpen = !qaOpen" :aria-expanded="qaOpen">
        <b>QA 数量校验 {{ qa && qa.diff === 0 ? '1/1 通过' : '0/1 通过 · 1 项差异' }}</b>
        <span>期望 {{ qa?.expected }} / 实际 {{ qa?.actual }} · {{ qaOpen ? '收起明细' : '展开明细' }}</span>
      </button>
      <div v-if="qaVisible && qaOpen" class="qa-detail">
        {{ qa?.names }} Pass 总数 ↔ QA1 Total：期望 {{ qa?.expected }}，实际 {{ qa?.actual }}，差异 {{ qa?.diff }} 颗。
      </div>

      <section class="mock-section">
        <h4>阶段汇总与良率趋势</h4>
        <div class="m-strip">
          <div class="sc"><div class="v">{{ kpi.input }}</div><div class="l">{{ kpi.single ? '测试总数' : '投入数量' }}</div></div>
          <div class="sc"><div class="v">{{ kpi.pass }}</div><div class="l">总 Pass</div></div>
          <div class="sc"><div class="v">{{ kpi.fail }}</div><div class="l">总 Fail</div></div>
          <div class="sc"><div class="v">{{ pct(kpi.yield) }}%</div><div class="l">{{ kpi.single ? '良率' : '整体良率（投入口径）' }}</div></div>
        </div>
        <div class="m-table-wrap">
          <table class="m-table summary-table">
            <thead><tr><th>阶段</th><th>文件数</th><th>测试总数</th><th>Pass</th><th>Fail</th><th>良率</th></tr></thead>
            <tbody>
              <template v-for="item in summary" :key="item.name">
                <tr class="stage-row" @click="toggleStage(item.name)">
                  <td><b>{{ openStages[item.name] ? '▾' : '▸' }} {{ item.name }}</b></td><td class="num">{{ item.files }}</td><td class="num">{{ item.rows }}</td><td class="num">{{ item.pass }}</td><td class="num">{{ item.fail }}</td><td class="num">{{ pct(item.yield) }}%</td>
                </tr>
                <tr v-if="openStages[item.name]"><td></td><td colspan="5">{{ item.name }} 阶段聚合 · 展开阶段明细表可核对每个文件</td></tr>
              </template>
            </tbody>
          </table>
        </div>
        <div class="trend-head"><b>良率趋势</b><span>柱 = 测试总数 · 线 = 良率</span></div>
        <div v-if="visibleRows.length" class="trend-plot">
          <div class="trend-bars">
            <div v-for="row in visibleRows" :key="row.key" class="trend-col"><i :style="{ height: `${row.rows / maxRows * 82}px` }" :title="`${row.stage}: ${row.rows}`"></i><span>{{ pct(rowYield(row)) }}%</span></div>
          </div>
          <svg class="trend-line" viewBox="0 0 600 120" preserveAspectRatio="none" aria-label="良率趋势折线"><polyline :points="trendPoints" /></svg>
        </div>
        <div v-else class="inline-empty">当前阶段无趋势数据</div>
        <div class="trend-labels"><span v-for="row in visibleRows" :key="row.key">{{ row.stage }}{{ row.file[0].includes('CP') ? `-W${row.index + 1}` : '' }}</span></div>
      </section>

      <details class="mock-section collapse" open>
        <summary>阶段明细表 <span>默认展开 · 行箭头查看元数据</span></summary>
        <div class="m-table-wrap wide">
          <table class="m-table detail-table">
            <thead><tr><th></th><th>阶段</th><th>WAFER_ID</th><th>程序名称</th><th>Lot ID</th><th>测试总数</th><th>Pass</th><th>Fail</th><th>良率</th><th>开始时间</th><th>结束时间</th><th>总测试时间</th><th>Handler</th></tr></thead>
            <tbody>
              <template v-for="row in visibleRows" :key="row.key">
                <tr>
                  <td><button class="row-toggle" :aria-label="`${openFiles[row.key] ? '收起' : '展开'} ${row.file[0]} 元数据`" :aria-expanded="!!openFiles[row.key]" @click="toggleFile(row.key)">{{ openFiles[row.key] ? '▾' : '▸' }}</button></td>
                  <td>{{ row.stage }}</td><td>{{ row.stage.startsWith('CP') ? String(row.index + 1).padStart(2, '0') : '-' }}</td><td>{{ row.file[3] }}</td><td>DEMO_LOT_{{ batch + 1 }}</td>
                  <td class="num">{{ row.rows }}</td><td class="num">{{ row.pass }}</td><td class="num">{{ row.rows - row.pass }}</td><td class="num">{{ pct(rowYield(row)) }}%</td>
                  <td>{{ row.file[4] }} 08:30</td><td>{{ row.file[4] }} 09:10</td><td>{{ uph(row).seconds.toFixed(1) }} s</td><td>DEMO_HANDLER_{{ row.index + 1 }}</td>
                </tr>
                <tr v-if="openFiles[row.key]"><td colspan="13"><div class="meta-grid"><span v-for="item in metadata(row)" :key="item[0]"><b>{{ item[0] }}</b>{{ item[1] }}</span></div></td></tr>
              </template>
              <tr v-if="!visibleRows.length"><td colspan="13" class="inline-empty">当前阶段没有可解析文件</td></tr>
            </tbody>
          </table>
        </div>
      </details>

      <details class="mock-section collapse" open>
        <summary>各 Site 良率矩阵 <span>Pass/Total · All Site 固定在右</span></summary>
        <div class="m-table-wrap wide">
          <table class="m-table matrix-table">
            <thead><tr><th>阶段</th><th v-for="site in 4" :key="site">Site {{ site }}</th><th>All Site</th></tr></thead>
            <tbody><tr v-for="row in visibleRows" :key="row.key"><td>{{ row.stage }}</td><td v-for="(site, index) in siteRows(row)" :key="index"><b :class="site.yield >= 95 ? 'good' : site.yield >= 90 ? 'warn' : 'bad'">{{ pct(site.yield) }}%</b><small>{{ site.pass }}/{{ site.total }}</small></td><td><b>{{ pct(rowYield(row)) }}%</b><small>{{ row.pass }}/{{ row.rows }}</small></td></tr></tbody>
          </table>
        </div>
      </details>

      <details class="mock-section collapse" open>
        <summary>Bin 分布 <span>默认全部合计，可下拉单阶段</span></summary>
        <div class="bin-toolbar">
          <label>阶段范围 <select v-model="binPhase" class="m-select"><option v-if="visibleRows.length" :value="TOTAL_BIN">全部合计（{{ visibleRows.length }} 个文件）</option><option v-for="row in visibleRows" :key="row.key" :value="row.key">{{ row.stage }} · {{ row.file[0] }}</option></select></label>
          <span>{{ stage || '全部阶段' }}（{{ visibleRows.length }} 个文件）</span>
        </div>
        <template v-if="selectedBin">
          <div class="bin-grid">
            <div class="bin-card"><h5>Bin 构成（{{ selectedBinLabel }}）</h5><div v-for="bin in bins" :key="bin.name" class="bin-row"><span>{{ bin.name }}</span><i :class="bin.pass ? 'pass' : 'fail'" :style="{ width: `${bin.value / maxBin * 100}%` }"></i><b>{{ bin.value }} · {{ pct(bin.value / selectedBin.rows * 100) }}%</b></div></div>
            <div class="bin-card"><h5>Site 良率（{{ selectedBinLabel }}）</h5><div v-for="(site, index) in selectedSites" :key="index" class="site-row"><span>Site {{ index + 1 }}</span><i :class="site.yield >= 95 ? 'pass' : site.yield >= 90 ? 'warn' : 'fail'" :style="{ width: `${site.yield}%` }"></i><b>{{ pct(site.yield) }}%</b></div></div>
          </div>
          <h5>Bin × Site 交叉表（{{ selectedBinLabel }}）</h5>
          <div class="m-table-wrap"><table class="m-table"><thead><tr><th>Bin</th><th v-for="site in 4" :key="site">Site {{ site }}</th><th>合计</th></tr></thead><tbody><tr v-for="bin in bins" :key="bin.name"><td>{{ bin.name }}</td><td v-for="(count, index) in bin.sites" :key="index" :title="`行内占比 ${pct(bin.value ? count / bin.value * 100 : 0)}%`">{{ count }}（{{ pct(bin.value ? count / bin.value * 100 : 0) }}%）</td><td>{{ bin.value }}（{{ pct(bin.value / selectedBin.rows * 100) }}%）</td></tr></tbody></table></div>
          <div class="uph-line"><b>UPH {{ uph(selectedBin).uph.toFixed(1) }}</b><span>平均 {{ uph(selectedBin).avg.toFixed(4) }} 秒</span><span>总耗时 {{ uph(selectedBin).seconds.toFixed(1) }} 秒</span><span>并行站点 4</span><span class="tag ok">自动检测 Test_Time</span></div>
        </template>
        <div v-else class="inline-empty">该阶段无 Bin × Site 数据 / 无 UPH 数据</div>
      </details>
      <div class="m-foot"><span>阶段为单选；QA 仅在全部 / FT 可见。</span><span>HTML 与 Excel 均导出整批口径。</span></div>
    </template>
  </MockFrame>
</template>

<style scoped>
.batch-head { margin-bottom: 4px; }
.batch-select { min-width: 260px; max-width: 100%; }
.batch-meta { font-size: 12px; color: var(--vp-c-text-2); margin-bottom: 12px; }
.empty-state { border: 1px dashed var(--vp-c-border); border-radius: 10px; padding: 28px 16px; display: grid; gap: 6px; text-align: center; color: var(--vp-c-text-2); }
.empty-state b { color: var(--vp-c-text-1); }
.stage-bar { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0; }
.qa-banner { width: 100%; display: flex; justify-content: space-between; gap: 12px; border: 1px solid; border-radius: 10px; padding: 10px 12px; cursor: pointer; text-align: left; }
.qa-banner.warn { color: var(--intro-warn); background: color-mix(in srgb, var(--intro-warn) 10%, var(--vp-c-bg)); }
.qa-banner.ok { color: var(--intro-ok); background: color-mix(in srgb, var(--intro-ok) 10%, var(--vp-c-bg)); }
.qa-detail { font-size: 12px; color: var(--vp-c-text-2); padding: 8px 12px; }
.mock-section { border: 1px solid var(--vp-c-border); border-radius: 12px; padding: 12px; margin: 12px 0; background: var(--vp-c-bg-soft); }
.mock-section h4, .mock-section h5 { margin: 0 0 10px; font-size: 13px; }
.collapse > summary { cursor: pointer; font-weight: 700; font-size: 13px; margin-bottom: 10px; }
.collapse > summary span { margin-left: 8px; font-size: 11px; font-weight: 500; color: var(--vp-c-text-2); }
.stage-row { cursor: pointer; }
.wide .m-table { min-width: 1480px; }
.detail-table td { white-space: nowrap; }
.row-toggle { border: 0; background: transparent; color: var(--vp-c-brand-1); cursor: pointer; font-size: 14px; }
.meta-grid { display: grid; grid-template-columns: repeat(3, minmax(180px, 1fr)); gap: 7px 16px; padding: 6px 4px; }
.meta-grid span { display: grid; gap: 2px; font-size: 11.5px; overflow-wrap: anywhere; }
.meta-grid b { color: var(--vp-c-text-2); }
.trend-head { display: flex; justify-content: space-between; margin: 14px 0 6px; font-size: 12px; }
.trend-head span { color: var(--vp-c-text-2); }
.trend-plot { position: relative; height: 126px; border-bottom: 1px solid var(--vp-c-border); }
.trend-bars { position: absolute; inset: 0; display: flex; align-items: flex-end; justify-content: space-around; }
.trend-col { width: 12%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 4px; font-size: 10px; }
.trend-col i { display: block; width: 46%; min-height: 3px; background: color-mix(in srgb, var(--vp-c-brand-1) 45%, transparent); border-radius: 4px 4px 0 0; }
.trend-line { position: absolute; inset: 0; width: 100%; height: 120px; pointer-events: none; }
.trend-line polyline { fill: none; stroke: var(--intro-info); stroke-width: 2.5; vector-effect: non-scaling-stroke; }
.trend-labels { display: flex; justify-content: space-around; font-size: 10.5px; color: var(--vp-c-text-2); padding-top: 5px; }
.matrix-table td { text-align: center; }
.matrix-table td:first-child { text-align: left; }
.matrix-table small { display: block; color: var(--vp-c-text-2); }
.matrix-table th:last-child, .matrix-table td:last-child { position: sticky; right: 0; background: var(--vp-c-bg-soft); box-shadow: -1px 0 var(--vp-c-border); }
.good { color: var(--intro-ok); }
.warn { color: var(--intro-warn); }
.bad { color: var(--intro-err); }
.bin-toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; font-size: 12px; }
.bin-toolbar label { display: flex; gap: 7px; align-items: center; }
.bin-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 10px 0 14px; }
.bin-card { border: 1px solid var(--vp-c-border); border-radius: 10px; padding: 10px; background: var(--vp-c-bg); }
.bin-row, .site-row { display: grid; grid-template-columns: 48px 1fr 112px; gap: 8px; align-items: center; margin: 8px 0; font-size: 11.5px; }
.bin-row i, .site-row i { height: 10px; border-radius: 4px; background: var(--vp-c-border); }
.bin-row i.pass, .site-row i.pass { background: var(--intro-ok); }
.bin-row i.fail, .site-row i.fail { background: var(--intro-err); }
.site-row i.warn { background: var(--intro-warn); }
.bin-row b, .site-row b { text-align: right; font-variant-numeric: tabular-nums; }
.uph-line { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; margin-top: 12px; font-size: 11.5px; }
.inline-empty { padding: 16px; text-align: center; color: var(--vp-c-text-2); font-size: 12px; }
@media (max-width: 720px) {
  .bin-grid, .meta-grid { grid-template-columns: 1fr; }
  .qa-banner { flex-direction: column; }
  .trend-col span { display: none; }
}
</style>
