<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import WeightChartMock from './WeightChartMock.vue'
import { formatWeight, parseWeight, WEIGHT_DEMO, type WeightDoc } from './weightDemoData'
import { download, toast } from '../useUi'

const src = ref(WEIGHT_DEMO)
const doc = ref<WeightDoc>(parseWeight(WEIGHT_DEMO))
const error = ref('')
const busy = ref(false)
const visible = ref<number[]>(doc.value.groups.map(g => g.index))
const visibleSlots = ref<number[]>([])
const showMean = ref(true)
const showLegend = ref(true)
const view = ref<'chart' | 'table'>('chart')
const exportOpen = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const slotTotal = computed(() => Math.max(0, ...doc.value.groups.map(g => g.series.length)))
const visibleGroups = computed(() => doc.value.groups.filter(g => visible.value.includes(g.index)))
const tableRows = computed(() => doc.value.groups.flatMap(g => [
  ...g.series.map((s, i) => ({ key: `${g.index}:${i}`, group: g, series: s, mean: false })),
  ...(showMean.value ? [{ key: `${g.index}:mean`, group: g, series: g.mean, mean: true }] : []),
]))
const palette = ['--vp-c-brand-1', '--intro-info', '--intro-violet', '--intro-warn']
const groupColor = (index: number) => `var(${palette[index % palette.length]})`

function apply(next: WeightDoc) {
  doc.value = next
  visible.value = next.groups.map(g => g.index)
  visibleSlots.value = Array.from({ length: Math.max(0, ...next.groups.map(g => g.series.length)) }, (_, i) => i)
  showMean.value = true; showLegend.value = true; error.value = ''
}
watch(src, value => {
  try { apply(parseWeight(value, '粘贴演示')) } catch (e) { error.value = (e as Error).message }
}, { immediate: true })
function pick() { fileInput.value?.click() }
async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  busy.value = true
  try {
    const text = await file.text()
    if (text.length > 2_000_000) throw new Error('文件超出可处理范围（上限 2,000,000 字符）')
    const next = parseWeight(text, file.name)
    src.value = text; apply(next)
    toast(`已载入 ${file.name}；仅本页使用，刷新即丢`)
  } catch (e) { error.value = (e as Error).message } finally { busy.value = false; input.value = '' }
}
function toggleGroup(index: number) { visible.value = visible.value.includes(index) ? visible.value.filter(x => x !== index) : [...visible.value, index] }
function toggleSlot(index: number) { visibleSlots.value = visibleSlots.value.includes(index) ? visibleSlots.value.filter(x => x !== index) : [...visibleSlots.value, index] }
function demoCsv() {
  const quote = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const rows = ['test_item,series,source_index,code,value']
  doc.value.groups.forEach(g => {
    const series = [...g.series, ...(showMean.value ? [g.mean] : [])]
    series.forEach(s => s.values.forEach((v, code) => rows.push([g.name, s.name, s.sourceIndex || '', code, v ?? ''].map(quote).join(','))))
  })
  download('weight-demo.csv', '\uFEFF' + rows.join('\r\n'), 'text/csv;charset=utf-8')
  toast('演示 CSV 已下载；应用正式导出以工作台导出菜单为准')
}
function exportPlan() { exportOpen.value = true }
function range(g: WeightDoc['groups'][number]) {
  const values = g.series.flatMap(s => s.values).filter((v): v is number => v != null)
  return { min: values.length ? Math.min(...values).toFixed(5) : 'N/A', max: values.length ? Math.max(...values).toFixed(5) : 'N/A', points: values.length }
}
</script>

<template>
  <div class="wd">
    <input ref="fileInput" type="file" accept=".csv,.txt,.h,.c" class="sr-only" @change="onFile">
    <div v-if="error" class="intro-note err" role="alert"><b>处理失败</b><div>{{ error }}</div><span>已成功载入的旧图与明细仍保留。</span></div>
    <section class="wd-file">
      <div><b :title="doc.filename">{{ doc.filename }}</b><span class="tag ok">已载入</span><div class="wd-meta">{{ doc.groups.length }} 测试项 · {{ doc.seriesCount }} 系列 · Code 0–{{ doc.codeMax }} · 仅本页使用，不写入数据库，刷新即丢</div></div>
      <button class="m-btn" :disabled="busy" @click="pick">{{ busy ? '处理中…' : '重新选择' }}</button>
      <button class="m-btn" @click="exportPlan">导出 Excel（复刻）</button>
    </section>

    <div class="wd-demo">
      <label for="weight-demo-source">粘贴声明演示（合成数据；仅演示 Trim Table 声明解析）</label>
      <textarea id="weight-demo-source" v-model="src" class="m-input" spellcheck="false" aria-label="权重声明输入"></textarea>
      <p>完整数值，无省略号；实际最多 2,000,000 字符 / 2,000 条声明 / 每条 1,024 点。改错会提示并保留旧图。</p>
    </div>

    <section class="wd-filters">
      <div class="m-toolbar"><b>测试项</b><span>已选 {{ visible.length }} / {{ doc.groups.length }}</span><span class="grow"></span><button class="m-btn" @click="visible = doc.groups.map(g => g.index)">全选</button><button class="m-btn" @click="visible = []">清空</button></div>
      <div class="chips wd-chips"><button v-for="g in doc.groups" :key="g.index" class="chipx" :class="{ on: visible.includes(g.index) }" @click="toggleGroup(g.index)"><i :style="{ background: groupColor(g.index) }"></i>{{ g.name }}</button></div>
      <div class="m-toolbar"><b>组内曲线</b><button v-for="n in slotTotal" :key="n" class="chipx" :class="{ on: visibleSlots.includes(n - 1) }" @click="toggleSlot(n - 1)">{{ n }}</button><span class="wd-meta">实线 / 虚线 / 点线 / 点划循环；槽位只影响图表，不影响明细或 xlsx。</span></div>
      <div class="m-toolbar"><label class="m-label"><input v-model="showMean" type="checkbox"> 显示均值</label><label class="m-label"><input v-model="showLegend" type="checkbox"> 显示图例</label><span class="grow"></span><button class="m-btn" @click="demoCsv">演示 CSV</button></div>
    </section>

    <div class="wd-tabs" role="tablist"><button role="tab" :aria-selected="view === 'chart'" :class="{ on: view === 'chart' }" @click="view = 'chart'">图表 <span>{{ visibleGroups.length }}</span></button><button role="tab" :aria-selected="view === 'table'" :class="{ on: view === 'table' }" @click="view = 'table'">数值明细 <span>{{ tableRows.length }}</span></button></div>
    <div v-if="view === 'chart'" class="wd-gallery">
      <WeightChartMock v-for="g in visibleGroups" :key="g.index" :group="g" :show-mean="showMean" :show-legend="showLegend" :visible-slots="visibleSlots" />
      <div v-if="!visibleGroups.length" class="intro-note wd-empty">未选择测试项。在「测试项」里勾选要画的项，或点「全选」。</div>
    </div>
    <div v-else class="wd-table-view">
      <p class="wd-meta">{{ tableRows.length }} 行 · {{ doc.groups.length }} 测试项 · 均值{{ showMean ? '已显示' : '已隐藏' }}。横向滚动看全部 Code，前两列固定。</p>
      <div class="m-table-wrap"><table class="m-table wd-table"><thead><tr><th>原序号</th><th>系列名</th><th v-for="code in doc.codeMax + 1" :key="code">{{ code - 1 }}</th></tr></thead><tbody><tr v-for="row in tableRows" :key="row.key" :class="{ mean: row.mean }"><td>{{ row.mean ? '' : row.series.sourceIndex }}</td><td><i :style="{ background: row.mean ? 'var(--vp-c-text-2)' : groupColor(row.group.index) }"></i>{{ row.series.name }}<span v-if="row.mean" class="tag">均值</span></td><td v-for="code in row.series.values.length" :key="code">{{ formatWeight(row.series.values[code - 1], row.series.decimals) }}</td><td v-for="code in doc.codeMax + 1 - row.series.values.length" :key="`empty-${code}`"></td></tr></tbody></table></div>
      <p class="wd-meta">表格始终包含全部测试项与曲线；测试项和槽位勾选只影响画廊，均值行随「显示均值」增减。缺测留空，不补 0。</p>
    </div>

    <div v-if="exportOpen" class="wd-export" role="dialog" aria-modal="true" aria-label="Excel 导出结构预览">
      <div class="m-toolbar"><b>Excel 导出结构预览</b><span class="grow"></span><button class="m-btn" @click="exportOpen = false">关闭</button></div>
      <p>应用生成 xlsx；这里只预览结构，不伪造二进制文件。测试项勾选决定 sheet，显示均值决定图线与均值行；槽位与图例开关不参与导出。</p>
      <div class="wd-sheet"><b>总览</b><span v-if="!visibleGroups.length">当前没有可见测试项</span><table v-else class="m-table"><thead><tr><th>序号</th><th>测试项</th><th>系列数</th><th>数据点数</th><th>最长 Code</th><th>最小权重</th><th>最大权重</th></tr></thead><tbody><tr v-for="g in visibleGroups" :key="g.index"><td>{{ g.index + 1 }}</td><td>{{ g.name }}</td><td>{{ g.series.length }}</td><td>{{ range(g).points }}</td><td>{{ Math.max(0, ...g.series.map(s => s.values.length - 1)) }}</td><td>{{ range(g).min }}</td><td>{{ range(g).max }}</td></tr></tbody></table></div>
      <div v-for="g in visibleGroups" :key="g.index" class="wd-sheet"><b>{{ g.name }} · 组 sheet</b><span>{{ g.series.length }} 条原始曲线{{ showMean ? ' + 均值图线与均值行' : '，不含均值' }} · 原序号 / 系列名 / Code 明细 · 返回总览链接</span></div>
    </div>
  </div>
</template>

<style scoped>
.wd { display:grid; gap:12px; }
.sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0); }
.wd-file { display:flex; align-items:center; gap:10px; flex-wrap:wrap; padding:12px; border:1px solid var(--vp-c-border); border-radius:9px; background:var(--vp-c-bg-soft); }
.wd-file > div:first-child { min-width:0; }
.wd-file > div:first-child > b { display:inline-block; max-width:36ch; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; vertical-align:middle; }
.wd-meta { color:var(--vp-c-text-2); font-size:12px; margin:5px 0 0; }
.wd-demo label { font-size:12px; font-weight:700; }
.wd-demo textarea { width:100%; min-height:130px; margin-top:6px; font-family:Consolas,monospace; font-size:12px; }
.wd-demo p { color:var(--vp-c-text-2); font-size:12px; margin:6px 0 0; }
.wd-filters { display:grid; gap:8px; padding:10px 12px; border:1px solid var(--vp-c-border); border-radius:9px; }
.wd-chips i { display:inline-block; width:8px; height:8px; border-radius:2px; }
.wd-tabs { display:flex; gap:6px; border-bottom:1px solid var(--vp-c-border); }
.wd-tabs button { padding:8px 14px; border:0; border-bottom:2px solid transparent; background:none; color:var(--vp-c-text-2); font:inherit; cursor:pointer; }
.wd-tabs button.on { color:var(--vp-c-brand-1); border-bottom-color:var(--vp-c-brand-1); font-weight:700; }
.wd-tabs span { padding:1px 6px; border-radius:9px; background:var(--vp-c-bg-soft); font-size:11px; }
.wd-gallery { display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:12px; }
.wd-empty { grid-column:1/-1; }
.wd-table-view { display:grid; gap:8px; }
.wd-table { min-width:max(100%,760px); }
.wd-table th:first-child,.wd-table td:first-child,.wd-table th:nth-child(2),.wd-table td:nth-child(2) { position:sticky; left:0; background:var(--vp-c-bg); z-index:1; }
.wd-table th:first-child { left:0; width:74px; }
.wd-table th:nth-child(2) { left:74px; min-width:210px; }
.wd-table td { white-space:nowrap; }
.wd-table td:nth-child(2) i { display:inline-block; width:7px; height:7px; border-radius:2px; margin-right:6px; }
.wd-table tr.mean { font-weight:700; }
.wd-export { display:grid; gap:10px; padding:14px; border:1px solid var(--vp-c-brand-1); border-radius:10px; background:var(--vp-c-bg-soft); }
.wd-export p { margin:0; color:var(--vp-c-text-2); font-size:12px; line-height:1.7; }
.wd-sheet { display:grid; gap:5px; padding:9px; border:1px solid var(--vp-c-border); border-radius:8px; background:var(--vp-c-bg); }
.wd-sheet > span { color:var(--vp-c-text-2); font-size:12px; }
</style>
