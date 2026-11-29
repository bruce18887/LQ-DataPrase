<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { VD_COLS, vdRows } from '../data'
import { toast, dialog, openCtx, download, mean, sd, cpkOf, gradeOf } from '../useUi'
import { miniHist } from '../charts'

type Col = (typeof VD_COLS)[number]
type St = {
  file: string
  pf: string
  site: string
  width: string
  pins: string[]
  cols: Record<string, boolean>
  hidden: Record<string, boolean>
  hl: Record<number, boolean>
  sort: { key: string; dir: 1 | -1 } | null
  filters: Record<string, string>
  draftFilters: Record<string, string>
}
const files = ref(['DEMO_FT_LOTD.csv', 'DEMO_FT_LOTC.csv'])
const cur = ref(0)
const states = reactive<Record<number, St>>({})
function state(i: number): St {
  if (!states[i]) states[i] = {
    file: files.value[i], pf: 'all', site: 'all', width: 'std', pins: ['serial', 'site', 'bin'],
    cols: { bin: true, rcont: true, vref: true, ibias: true, osc: true },
    hidden: { ibias: true }, hl: {}, sort: null, filters: {}, draftFilters: {},
  }
  return states[i]
}
const s = computed(() => state(cur.value))
const rows = computed(() => vdRows(cur.value))
const filtered = computed(() => rows.value.filter(r =>
  (s.value.pf === 'all' || (s.value.pf === 'fail') === r.fail) &&
  (s.value.site === 'all' || r.site === s.value.site) &&
  VD_COLS.every(c => {
    const term = (s.value.filters[c.key] || '').trim().toLowerCase()
    if (!term) return true
    const value = String(r[c.key]).toLowerCase()
    return c.test && c.key !== 'bin' ? Number(term) === Number(r[c.key]) : value.includes(term)
  }),
))
const vis = computed(() => {
  const sort = s.value.sort
  if (!sort) return filtered.value
  return [...filtered.value].sort((a, b) => {
    const av = a[sort.key], bv = b[sort.key]
    return (typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv))) * sort.dir
  })
})
const cols = computed(() => VD_COLS.filter(c => (!c.test || s.value.cols[c.key]) && !s.value.hidden[c.key]))
const testCols = VD_COLS.filter(c => c.test)
const pad = computed(() => s.value.width === 'compact' ? '4px 6px' : s.value.width === 'wide' ? '10px 16px' : '7px 10px')
const pass = computed(() => rows.value.filter(r => !r.fail).length)
const y = computed(() => pass.value / rows.value.length * 100)
const lowCpk = computed(() => VD_COLS.filter(c => c.test && c.key !== 'bin' && cpkOf(rows.value.map(r => Number(r[c.key])), c.lo, c.hi) < 1.33).length)
const colQuery = ref('')
const colMenu = ref(false)
const matchedCols = computed(() => testCols.filter(c => !colQuery.value || c.label.toLowerCase().includes(colQuery.value.toLowerCase())))
function selectMatches() {
  matchedCols.value.forEach(c => { s.value.cols[c.key] = true; s.value.hidden[c.key] = false })
  colQuery.value = ''
}
function addFile() {
  if (files.value.length >= 4) { toast('最多同时打开 4 个文件，请先关闭一个标签页', 'warn'); return }
  const pool = ['DEMO_FT_LOTA.csv', 'DEMO_FT_LOTB.csv', 'DEMO_CP_WAFER01.csv']
  const next = pool.find(f => !files.value.includes(f))
  if (!next) return
  files.value.push(next); cur.value = files.value.length - 1
}
function closeTab(i: number) {
  if (files.value.length <= 1) return
  files.value.splice(i, 1)
  cur.value = i < cur.value ? cur.value - 1 : Math.min(cur.value, files.value.length - 1)
  const next = files.value.map((_, n) => n).map(old => ({ old, st: states[old] }))
  const rebuilt: Record<number, St> = {}
  next.forEach((item, n) => { if (item.st) rebuilt[n] = { ...item.st, file: files.value[n] } })
  Object.keys(states).forEach(k => delete states[+k])
  Object.assign(states, rebuilt)
}
function chooseFile(value: string) {
  s.value.file = value
  s.value.pf = 'all'; s.value.site = 'all'; s.value.cols = { bin: true, rcont: true, vref: true, ibias: true, osc: true }
  s.value.sort = null; s.value.filters = {}; s.value.draftFilters = {}; s.value.hl = {}
}
function sortBy(key: string) {
  s.value.sort = s.value.sort?.key === key ? { key, dir: s.value.sort.dir === 1 ? -1 : 1 } : { key, dir: 1 }
  s.value.hl = {}
}
function applyFilters() { s.value.filters = { ...s.value.draftFilters }; s.value.hl = {}; toast('列筛选已应用（演示）') }
function resetFilters() { s.value.filters = {}; s.value.draftFilters = {}; s.value.hl = {} }
function cellCtx(e: MouseEvent, r: Record<string, unknown>, key: string) {
  e.preventDefault()
  if (key === 'serial') {
    const serial = Number(r.serial)
    openCtx(e.clientX, e.clientY, [{ label: s.value.hl[serial] ? '取消高亮' : '高亮此行', fn: () => s.value.hl[serial] = !s.value.hl[serial] }])
  } else if (key === 'bin' && r.bin !== 1) {
    openCtx(e.clientX, e.clientY, [{ label: '定位到 Fail 单元格', fn: () => {
      const target = VD_COLS.find(c => c.test && c.key !== 'bin' && (Number(r[c.key]) < c.lo || Number(r[c.key]) > c.hi))
      if (target) { s.value.cols[target.key] = true; s.value.hidden[target.key] = false; toast(`已定位到 ${target.label} 的 Fail 单元格（演示）`) }
    } }])
  }
}
function headCtx(e: MouseEvent, c: Col) {
  e.preventDefault()
  const items = [{ label: c.test ? '复制测试项名字' : '复制列名', fn: () => { navigator.clipboard?.writeText(c.label).catch(() => {}); toast(`已复制 ${c.label}`) } }]
  if (c.test && c.key !== 'bin') items.push({ label: '展示分布图', fn: () => {
    const vals = rows.value.map(r => Number(r[c.key]))
    const cpk = cpkOf(vals, c.lo, c.hi)
    dialog(`分布图 · ${c.label}`, `<svg id="vd-hist" viewBox="0 0 520 240" style="width:100%;height:auto"></svg><p>N ${vals.length} · Mean ${mean(vals).toFixed(4)} · STD ${sd(vals).toFixed(4)} · CPK ${cpk.toFixed(4)}（${gradeOf(cpk)} 级）</p>`)
    requestAnimationFrame(() => { const el = document.getElementById('vd-hist') as unknown as SVGSVGElement; if (el) miniHist(el, vals, { limits: true, lo: c.lo, hi: c.hi, kde: true, bins: 16 }) })
  } })
  openCtx(e.clientX, e.clientY, items)
}
function exportCsv() {
  const csv = cols.value.map(c => c.label).join(',') + '\n' + vis.value.map(r => cols.value.map(c => c.test && c.key !== 'bin' ? Number(r[c.key]).toFixed(4) : r[c.key]).join(',')).join('\n')
  download('view-data-demo.csv', csv, 'text/csv')
  toast(`CSV 已同步下载（${vis.value.length} 行，与当前过滤一致）`)
}
function fmt(r: Record<string, unknown>, c: Col) { return c.test && c.key !== 'bin' ? Number(r[c.key]).toFixed(4) : String(r[c.key]) }
function unitOf(key: string) { return ({ rcont: 'ohm', vref: 'V', ibias: 'uA', osc: 'MHz' } as Record<string, string>)[key] || '' }
function isFail(r: Record<string, unknown>, c: Col) { return c.key === 'bin' ? r.bin !== 1 : c.test && (Number(r[c.key]) < c.lo || Number(r[c.key]) > c.hi) }
</script>

<template>
  <MockFrame title="数据管理 · 查看数据">
    <div class="m-toolbar tabs">
      <button v-for="(f, i) in files" :key="`${f}-${i}`" class="chipx" :class="{ on: i === cur }" @click="cur = i">{{ f }}<span class="tab-close" @click.stop="closeTab(i)">×</span></button>
      <button class="chipx" @click="addFile">＋ 打开文件</button><span class="m-label">最多 4 个独立标签</span>
    </div>
    <div class="m-toolbar">
      <select :value="s.file" class="m-select" @change="chooseFile(($event.target as HTMLSelectElement).value)"><option v-for="f in files" :key="f">{{ f }}</option></select>
      <button class="m-btn" @click="s.hl = {}; toast('数据已重新加载（演示）')">加载数据</button>
      <button class="m-btn" @click="toast('Excel 后台作业已提交（演示）· 口径=当前过滤')">导出 Excel</button><button class="m-btn" @click="exportCsv">导出 CSV</button>
    </div>
    <div class="m-toolbar">
      <div class="col-selector"><button class="m-btn" @click="colMenu = !colMenu">显示测试列（{{ testCols.filter(c => s.cols[c.key]).length }}）</button><div v-if="colMenu" class="col-menu"><input v-model="colQuery" class="m-input" placeholder="搜索测试项"><button class="m-btn" @click="selectMatches">Enter 全选匹配</button><label v-for="c in matchedCols" :key="c.key"><input v-model="s.cols[c.key]" type="checkbox" @change="s.hidden[c.key] = false"> {{ c.label }}<span v-if="s.hidden[c.key]" class="m-label">（默认隐藏）</span></label><button class="m-btn" @click="testCols.forEach(c => s.cols[c.key] = false)">清空</button></div></div>
      <select v-model="s.pf" class="m-select"><option value="all">Pass + Fail</option><option value="pass">仅 Pass</option><option value="fail">仅 Fail</option></select>
      <select v-model="s.site" class="m-select"><option value="all">全部 Site</option><option>S1</option><option>S2</option><option>S3</option><option>S4</option></select>
      <select v-model="s.width" class="m-select"><option value="compact">列宽 · 适应内容</option><option value="std">列宽 · 手动调整</option><option value="wide">列宽 · 适应网格</option></select>
      <select v-model="s.pins" class="m-select" multiple size="1" aria-label="固定列"><option value="serial">Serial</option><option value="site">Site</option><option value="bin">SW_Bin</option><option value="rcont">RCONT_01</option><option value="vref">VREF_TRIM</option><option value="ibias">IBIAS_TRIM</option><option value="osc">OSC_CAL</option></select>
      <span class="m-label">固定列（多选）</span>
    </div>
    <div class="quality-bar"><span>Total <b>{{ rows.length }}</b></span><span>Pass <b class="ok-text">{{ pass }}</b></span><span>Fail <b class="err-text">{{ rows.length - pass }}</b></span><span>Yield <b>{{ y.toFixed(2) }}%</b></span><span v-if="lowCpk" class="tag err">{{ lowCpk }} 个参数 CPK 不足</span><small>只读概览，不可点击</small></div>
    <div class="m-table-wrap">
      <table class="m-table view-table">
        <thead><tr><th v-for="c in cols" :key="c.key" :class="{ sticky: s.pins.includes(c.key) }" :style="{ padding: pad }" @contextmenu="headCtx($event, c)"><button class="sort-btn" @click="sortBy(c.key)">{{ c.label }}<template v-if="c.test && c.key !== 'bin'"> ({{ unitOf(c.key) }})<template v-if="c.key === 'rcont'"> [0, 4]</template><template v-else-if="c.key === 'vref'"> [1.1, 1.3]</template><template v-else-if="c.key === 'ibias'"> [9, 12]</template><template v-else> [23, 26]</template></template></button><input v-model="s.draftFilters[c.key]" class="head-input" :placeholder="c.test && c.key !== 'bin' ? '数值筛选' : '文本筛选'"></th></tr></thead>
        <tbody><tr v-for="r in vis" :key="String(r.serial)" :class="{ hl: s.hl[Number(r.serial)] }"><td v-for="c in cols" :key="c.key" :class="{ sticky: s.pins.includes(c.key), fail: isFail(r, c), num: c.test }" :style="{ padding: pad }" @contextmenu="cellCtx($event, r, c.key)">{{ fmt(r, c) }}</td></tr><tr v-if="!vis.length"><td :colspan="cols.length" class="empty-cell">没有匹配的数据</td></tr></tbody>
      </table>
    </div>
    <div class="m-foot"><button class="m-btn" @click="applyFilters">Apply</button><button class="m-btn" @click="resetFilters">Reset</button><span>共 {{ rows.length }} 条（Fail: {{ rows.length - pass }} 行）· 当前显示 {{ vis.length }} 行</span></div>
    <div class="m-foot"><span>发布版表头统计开启后显示 Valid N · Fail N 第三行；关闭后为两行紧凑表头。</span><span>IBIAS_TRIM 默认隐藏，可在「显示测试列」中取消隐藏。</span></div>
  </MockFrame>
</template>

<style scoped>
.tabs { align-items: center; }
.tab-close { margin-left: 6px; font-weight: 700; }
.col-selector { position: relative; }
.col-menu { position: absolute; z-index: 6; top: calc(100% + 5px); left: 0; display: grid; width: 230px; padding: 10px; background: var(--vp-c-bg); border: 1px solid var(--vp-c-border); border-radius: 9px; box-shadow: 0 8px 24px rgb(0 0 0 / 16%); }
.col-menu label { padding: 5px 0; color: var(--vp-c-text-2); font-size: 12px; }
.quality-bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 10px; padding: 8px 10px; background: var(--vp-c-bg-soft); border-radius: 8px; font-size: 12px; }
.quality-bar small { margin-left: auto; color: var(--vp-c-text-3); }
.ok-text { color: var(--intro-ok); }
.err-text { color: var(--intro-err); }
.view-table { min-width: 900px; }
.view-table th { min-width: 125px; vertical-align: top; }
.sort-btn { padding: 0; color: inherit; background: none; border: 0; text-align: left; white-space: normal; cursor: pointer; }
.head-input { display: block; width: 100%; margin-top: 5px; padding: 2px 4px; color: var(--vp-c-text-1); background: var(--vp-c-bg); border: 1px solid var(--vp-c-border); border-radius: 4px; font-size: 10px; font-weight: 400; }
.sticky { position: sticky; z-index: 1; background: var(--vp-c-bg-soft); box-shadow: 2px 0 5px rgb(0 0 0 / 6%); }
.hl td { background: color-mix(in srgb, var(--intro-warn) 24%, var(--vp-c-bg)) !important; }
.empty-cell { padding: 28px; color: var(--vp-c-text-2); text-align: center; }
</style>
