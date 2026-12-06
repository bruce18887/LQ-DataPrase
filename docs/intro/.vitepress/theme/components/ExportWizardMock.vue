<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import MockFrame from './MockFrame.vue'
import { EX_PARAMS } from '../data'
import { toast, mulberry32, normalGen, useThemeRedraw } from '../useUi'
import { miniHist } from '../charts'

type PatternType = 'prefix' | 'suffix' | 'contains'
type Strategy = 'first' | 'specific' | 'multi'
interface GroupPattern { type: PatternType; text: string }
interface GroupRule { id: string; name: string; patterns: GroupPattern[] }
type JobPhase = 'idle' | 'queued' | 'running' | 'done' | 'failed' | 'gaveup' | 'busy'
const currentFile = ref('DEMO_FT_LOTD.csv')
const q = ref('')
const allParams = [...EX_PARAMS, ...Array.from({ length: 120 }, (_, i) => `DEMO_${['TRIM', 'CAL', 'ADC', 'DAC', 'SENS', 'REG'][i % 6]}_${String(i + 1).padStart(3, '0')}`)]
const sel = reactive<Record<string, boolean>>(Object.fromEntries(EX_PARAMS.slice(0, 6).map(p => [p, true])))
const cfg = reactive({ limit: true, s3: false, s4: false, s6: true, normal: false, barwidth: 80 })
const sigma = ref(3)
const ignoreNoLimit = ref(false)
const groups = ref<GroupRule[]>([
  { id: 'g_trim', name: 'Trim 类', patterns: [{ type: 'contains', text: 'TRIM' }] },
  { id: 'g_osc', name: 'OSC 类', patterns: [{ type: 'prefix', text: 'OSC' }] },
  { id: 'g_cal', name: '校准类', patterns: [{ type: 'suffix', text: 'CAL' }] },
])
const strategy = ref<Strategy>('first')
const maxItems = ref(50)
const jobPhase = ref<JobPhase>('idle')
const jobKind = ref<'Excel' | 'PPT'>('Excel')
const jobProgress = ref(0)
const queuePosition = ref(0)
const jobError = ref('')
let timer: ReturnType<typeof setInterval> | null = null
const selList = computed(() => allParams.filter(p => sel[p]))
const visParams = computed(() => allParams.filter(p => !q.value || p.toLowerCase().includes(q.value.toLowerCase())))
const typeRank: Record<PatternType, number> = { suffix: 3, contains: 2, prefix: 1 }
function matchScore(param: string, rule: GroupRule) {
  const name = param.toLowerCase()
  let best: { rank: number; len: number } | null = null
  for (const pattern of rule.patterns) {
    const text = pattern.text.trim().toLowerCase()
    if (!text) continue
    const hit = pattern.type === 'prefix' ? name.startsWith(text) : pattern.type === 'suffix' ? name.endsWith(text) : name.includes(text)
    if (!hit) continue
    const score = { rank: typeRank[pattern.type], len: text.length }
    if (!best || score.rank > best.rank || (score.rank === best.rank && score.len > best.len)) best = score
  }
  return best
}
const validGroups = computed(() => groups.value.filter(g => g.name.trim() && g.patterns.some(p => p.text.trim())))
const hasGrouping = computed(() => validGroups.value.length > 0)
const groupingPreview = computed(() => {
  const buckets = new Map<string, string[]>(validGroups.value.map(g => [g.id, []]))
  const other: string[] = []
  let conflicts = 0
  for (const param of selList.value) {
    const hits = validGroups.value.map(rule => ({ rule, score: matchScore(param, rule) })).filter((x): x is { rule: GroupRule; score: { rank: number; len: number } } => !!x.score)
    if (!hits.length) { other.push(param); continue }
    if (hits.length > 1) conflicts++
    if (strategy.value === 'multi') { hits.forEach(hit => buckets.get(hit.rule.id)!.push(param)); continue }
    let chosen = hits[0]
    if (strategy.value === 'specific') chosen = hits.reduce((a, b) => b.score.rank > a.score.rank || (b.score.rank === a.score.rank && b.score.len > a.score.len) ? b : a)
    buckets.get(chosen.rule.id)!.push(param)
  }
  const rows = groups.value.filter(g => g.name.trim()).map(g => ({ name: g.name.trim(), params: buckets.get(g.id) || [], configured: validGroups.value.some(v => v.id === g.id) }))
  if (hasGrouping.value) rows.push({ name: '其他', params: other, configured: true })
  const sheets = hasGrouping.value ? 1 + rows.reduce((sum, row) => sum + (row.configured ? Math.ceil(row.params.length / maxItems.value) : 0), 0) : selList.value.length
  return { rows, sheets, conflicts, instances: rows.reduce((sum, row) => sum + row.params.length, 0) }
})
function addGroup() { groups.value.push({ id: `g_${Date.now().toString(36)}`, name: '', patterns: [{ type: 'prefix', text: '' }] }) }
function removeGroup(i: number) { groups.value.splice(i, 1) }
function moveGroup(i: number, delta: number) {
  const target = i + delta
  if (target < 0 || target >= groups.value.length) return
  const next = [...groups.value]; [next[i], next[target]] = [next[target], next[i]]; groups.value = next
}
function addPattern(i: number) { groups.value[i].patterns.push({ type: 'prefix', text: '' }) }
function removePattern(gi: number, pi: number) { groups.value[gi].patterns.splice(pi, 1) }
function loadPackingSample() { allParams.forEach(p => sel[p] = true); q.value = ''; toast(`已装入 ${allParams.length} 个合成测试项`) }
const preview = ref<SVGSVGElement | null>(null)
function drawPreview() {
  if (!preview.value) return
  const n = normalGen(mulberry32(20261112)), vals: number[] = []
  for (let i = 0; i < 400; i++) vals.push(2.2 + 0.72 * n())
  miniHist(preview.value, vals, { bins: 22, barwidth: cfg.barwidth, limits: cfg.limit, lo: 0, hi: 4, sigma: { 3: cfg.s3, 4: cfg.s4, 6: cfg.s6 }, normal: cfg.normal })
}
watch([cfg, sigma], () => nextTick(drawPreview), { deep: true })
onMounted(drawPreview)
useThemeRedraw(drawPreview)
const sigRows = computed(() => selList.value.slice(0, 5).map((p, i) => { const m = 2.2 + i * 0.35, s = 0.5 + i * 0.07; return { p, m, s, lo: m - sigma.value * s, hi: m + sigma.value * s } }))
const jobActive = computed(() => jobPhase.value === 'queued' || jobPhase.value === 'running')
const jobLabel = computed(() => ({
  idle: '空闲', queued: queuePosition.value ? `排队中 · 前面 ${queuePosition.value} 个` : '排队中', running: `${Math.round(jobProgress.value)}%`,
  done: `${jobKind.value} 完成 · 已下载`, failed: '作业失败', gaveup: '已停止等待 · 作业未取消', busy: '503 · 未进入队列',
}[jobPhase.value]))
const jobNote = computed(() => ({
  failed: jobError.value || '后端作业失败，请按提示修正后重试。', gaveup: '本页只是停止轮询，后端作业仍会继续。',
  busy: '过载准入拒绝，稍后重试；这不是排队。', done: '演示产物已就绪并自动下载。',
}[jobPhase.value] || ''))
function clearJobTimer() { if (timer) clearInterval(timer); timer = null }
function runJob(kind: 'Excel' | 'PPT') {
  if (!currentFile.value) { toast('请先选择文件', 'warn'); return }
  if (!selList.value.length) { toast('请先选择要导出的参数', 'warn'); return }
  if (kind === 'PPT' && hasGrouping.value) { toast('PPT 不支持测试项归类：请先删除分类或改用 Excel', 'warn'); return }
  const invalid = groups.value.some(g => g.name.trim() && (!g.patterns.some(p => p.text.trim()) || g.name.trim() === '其他'))
  if (invalid) { toast('分类名不能为「其他」，已命名分类至少需要一个有效条件', 'err'); return }
  clearJobTimer(); jobKind.value = kind; jobPhase.value = 'queued'; jobProgress.value = 0; queuePosition.value = 3; jobError.value = ''
  let tick = 0
  timer = setInterval(() => {
    tick++
    if (tick <= 4) { queuePosition.value = Math.max(0, 4 - tick); return }
    jobPhase.value = 'running'; queuePosition.value = 0; jobProgress.value = Math.min(100, jobProgress.value + 9)
    if (jobProgress.value >= 100) { clearJobTimer(); jobPhase.value = 'done'; toast(`${kind} 后台作业完成并下载（演示）`) }
  }, 180)
}
function stopWaiting() { if (!jobActive.value) return; clearJobTimer(); jobPhase.value = 'gaveup'; toast('导出仍在进行，本页已停止等待；作业没有被取消', 'warn') }
function simulateBusy() { if (jobActive.value) return; clearJobTimer(); jobPhase.value = 'busy'; jobProgress.value = 0; toast('服务器繁忙，请稍后重试（503，未进入作业队列）', 'err') }
function simulateFailure() { if (jobActive.value) return; clearJobTimer(); jobPhase.value = 'failed'; jobError.value = '图表渲染失败：参数 OSC_CAL 没有可用数据（演示）'; toast('导出作业失败（演示）', 'err') }
function exportSigma() { if (!selList.value.length) { toast('请先选择参数', 'warn'); return }; toast(`Sigma Limit ${sigma.value}σ xlsx 已同步下载（演示）`) }
onBeforeUnmount(clearJobTimer)
</script>

<template>
  <MockFrame title="数据管理 · 导出工具（单页四区）">
    <div class="m-toolbar"><strong>批量导出参数分布图</strong><span class="grow"></span><label class="m-label">当前文件 <select v-model="currentFile" class="m-select"><option value="">（未选择）</option><option>DEMO_FT_LOTD.csv</option><option>DEMO_FT_LOTC.csv</option><option>DEMO_FT_LOTB.csv</option></select></label></div>
    <div v-if="!currentFile" class="export-empty"><b>选择文件后即可导出参数分布图</b><p>请先在上方「当前文件」选择器里选择数据文件。</p></div>
    <template v-else>
      <section class="export-section">
        <header><span class="step-no">1</span><strong>选择参数</strong><span class="m-label">已选 {{ selList.length }} / 共 {{ allParams.length }} 个</span></header>
        <div class="m-toolbar"><input v-model="q" class="m-input" placeholder="搜索测试项" style="width:210px"><button class="m-btn" @click="allParams.forEach(p => sel[p] = true)">全选</button><button class="m-btn" @click="Object.keys(sel).forEach(k => sel[k] = false)">清空</button><span class="m-label">搜索后 Enter 全选匹配</span></div>
        <div class="chips"><button v-for="p in visParams" :key="p" class="chipx" :class="{ on: sel[p] }" @click="sel[p] = !sel[p]">{{ p }}<span v-if="sel[p]"> ×</span></button></div>
        <p class="section-note">真实页面在本区提供「快速选择 · 前 X 个 Total Fail 测试项」：X 默认 10、可设 1–100，按 Total Fail 降序选取并回填参数选择器（不自动导出），再点批量导出；导出顺序仍按测试数据列序，沿用当前图表开关与分组配置。</p>
      </section>
      <section class="export-section">
        <header><span class="step-no">2</span><strong>测试项归类</strong><span class="m-label">可选 · 前缀 / 后缀 / 包含</span></header>
        <div class="m-toolbar"><label>冲突策略 <select v-model="strategy" class="m-select"><option value="first">首个命中（推荐）</option><option value="specific">最具体优先</option><option value="multi">允许一个参数多属</option></select></label><label>每页最多 <select v-model.number="maxItems" class="m-select"><option :value="30">30 项</option><option :value="50">50 项</option><option :value="100">100 项</option></select></label><button class="m-btn" @click="loadPackingSample">装入装箱样例</button></div>
        <div v-for="(g, gi) in groups" :key="g.id" class="group-card">
          <div class="group-head"><input v-model="g.name" class="m-input" placeholder="分类名" aria-label="分类名"><button class="m-btn" :disabled="gi === 0" @click="moveGroup(gi, -1)">上移</button><button class="m-btn" :disabled="gi === groups.length - 1" @click="moveGroup(gi, 1)">下移</button><button class="m-btn danger" @click="removeGroup(gi)">删除分类</button></div>
          <div v-for="(p, pi) in g.patterns" :key="pi" class="pattern-row"><select v-model="p.type" class="m-select"><option value="prefix">前缀</option><option value="suffix">后缀</option><option value="contains">包含</option></select><input v-model="p.text" class="m-input" placeholder="匹配文本" aria-label="匹配文本"><button class="m-btn" @click="removePattern(gi, pi)">删除条件</button></div>
          <button class="m-btn" @click="addPattern(gi)">+ 条件</button>
        </div>
        <button class="m-btn pri" @click="addGroup">+ 添加分类</button>
        <div class="preview-box"><div v-for="(row, i) in groupingPreview.rows" :key="i"><b>{{ row.name }}</b>：{{ row.configured ? `${row.params.length} 项` : '未配置条件（不参与导出）' }}<span v-if="row.params.length">（{{ row.params.slice(0, 3).join(', ') }}…）</span></div><p>预计 {{ groupingPreview.sheets }} 张 sheet · 冲突 {{ groupingPreview.conflicts }} 项<template v-if="strategy === 'multi'"> · 共 {{ groupingPreview.instances }} 项次</template></p></div>
        <p class="section-note">组内条件为「或」，匹配不区分大小写；未命中进「其他」。多属按出现次数计 sheet 与装箱。</p>
      </section>
      <section class="export-section chart-section">
        <header><span class="step-no">3</span><strong>图表配置</strong><span class="m-label">叠层与柱宽</span></header>
        <div class="demo-controls"><label><input v-model="cfg.limit" type="checkbox"> Limit</label><label><input v-model="cfg.s3" type="checkbox"> 3σ</label><label><input v-model="cfg.s4" type="checkbox"> 4σ</label><label><input v-model="cfg.s6" type="checkbox"> 6σ</label><label><input v-model="cfg.normal" type="checkbox"> 正态分布</label><label>柱宽 <input v-model.number="cfg.barwidth" type="range" min="10" max="100" step="5">{{ cfg.barwidth }}%</label></div>
        <svg ref="preview" viewBox="0 0 760 240" class="demo-svg" role="img" aria-label="导出图表配置实时预览"></svg>
      </section>
      <section class="export-section">
        <header><span class="step-no">4</span><strong>导出</strong><span class="m-label">Sigma Limit / Excel / PPT</span></header>
        <div class="m-toolbar"><label>Sigma 范围 <select v-model.number="sigma" class="m-select"><option :value="3">3 Sigma</option><option :value="4">4 Sigma</option><option :value="6">6 Sigma</option></select></label><label class="m-label"><input v-model="ignoreNoLimit" type="checkbox"> 忽略无 Limit（仅 Sigma Limit）</label><button class="m-btn" :disabled="!selList.length" @click="exportSigma">导出 Sigma Limit</button></div>
        <div class="export-summary"><span class="tag info">已选 {{ selList.length }} 项</span><span class="tag">{{ hasGrouping ? `${validGroups.length} 个分类` : '未归类 · 每项一 sheet' }}</span><span class="tag">每页 {{ maxItems }} 项</span><span class="tag ok">预计 {{ groupingPreview.sheets }} 张 sheet</span></div>
        <div v-if="hasGrouping" class="inline-warn">当前有有效归类：PPT 不可用，请选 Excel 或先删除分类。</div>
        <div class="m-table-wrap"><table class="m-table"><thead><tr><th>参数</th><th>Mean</th><th>STD</th><th>{{ sigma }}σ Low</th><th>{{ sigma }}σ High</th></tr></thead><tbody><tr v-for="r in sigRows" :key="r.p"><td>{{ r.p }}</td><td class="num">{{ r.m.toFixed(4) }}</td><td class="num">{{ r.s.toFixed(4) }}</td><td class="num">{{ r.lo.toFixed(4) }}</td><td class="num">{{ r.hi.toFixed(4) }}</td></tr><tr v-if="!sigRows.length"><td colspan="5">请先选择参数</td></tr></tbody></table></div>
        <div class="m-toolbar"><button class="m-btn pri" :disabled="jobActive || !selList.length" @click="runJob('Excel')">批量导出 Excel</button><button class="m-btn pri" :disabled="jobActive || !selList.length" @click="runJob('PPT')">批量导出 PPT</button><span v-if="jobPhase !== 'idle'" class="job-chip" :class="{ done: jobPhase === 'done', warn: ['gaveup', 'busy', 'failed'].includes(jobPhase) }" role="status"><i :style="{ width: `${jobPhase === 'done' ? 100 : jobProgress}%` }"></i>{{ jobLabel }}</span><button v-if="jobActive" class="m-btn" @click="stopWaiting">停止等待</button></div>
        <div v-if="jobNote" class="job-note">{{ jobNote }}</div>
        <div class="m-foot"><span>真实应用作业在后台队列执行；停止等待不取消后端作业。</span><span><button class="m-btn" @click="simulateBusy">演示 503</button> <button class="m-btn" @click="simulateFailure">演示失败</button></span></div>
      </section>
    </template>
  </MockFrame>
</template>

<style scoped>
.export-section { margin-bottom: 14px; padding: 12px; background: var(--vp-c-bg); border: 1px solid var(--vp-c-border); border-radius: 10px; }
.export-section > header { display: flex; align-items: center; gap: 9px; margin-bottom: 10px; }
.step-no { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; color: #fff; background: var(--vp-c-brand-1); border-radius: 50%; font-size: 12px; font-weight: 700; }
.group-card { margin-bottom: 9px; padding: 9px; background: var(--vp-c-bg-soft); border: 1px dashed var(--vp-c-border); border-radius: 9px; }
.group-head, .pattern-row { display: flex; flex-wrap: wrap; gap: 7px; align-items: center; margin-bottom: 7px; }
.preview-box { margin-top: 10px; padding: 9px 11px; color: var(--vp-c-text-2); background: var(--vp-c-bg-soft); border-radius: 8px; font-size: 12px; }
.preview-box b { color: var(--vp-c-text-1); }
.section-note { color: var(--vp-c-text-3); font-size: 11px; }
.demo-controls { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 8px; color: var(--vp-c-text-2); font-size: 12px; }
.demo-svg { width: 100%; height: auto; }
.export-summary { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 9px; }
.inline-warn { margin-bottom: 9px; padding: 7px 10px; color: var(--intro-warn); background: color-mix(in srgb, var(--intro-warn) 10%, var(--vp-c-bg)); border-radius: 8px; font-size: 12px; }
.job-chip { display: inline-flex; align-items: center; gap: 7px; padding: 5px 9px; color: var(--vp-c-text-2); background: var(--vp-c-bg-soft); border: 1px solid var(--vp-c-border); border-radius: 999px; font-size: 12px; }
.job-chip i { display: block; width: 0; height: 6px; background: var(--vp-c-brand-1); border-radius: 9px; }
.job-chip.done { color: var(--intro-ok); }
.job-chip.warn { color: var(--intro-warn); }
.job-note { margin: 8px 0; color: var(--intro-warn); font-size: 12px; }
.export-empty { padding: 42px 20px; color: var(--vp-c-text-2); text-align: center; background: var(--vp-c-bg-soft); border: 1px dashed var(--vp-c-border); border-radius: 10px; }
</style>
