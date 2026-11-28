<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import MockFrame from './MockFrame.vue'
import { FC_FILES, FC_BASE } from '../data'
import { toast, mulberry32 } from '../useUi'

const f1 = ref(0)
const f2 = ref(3)
const thr = ref(3)
const serials = ref<number[]>(Array.from({ length: 10 }, (_, i) => i + 1))
const rule = ref<'A' | 'B' | 'C'>('A')
const chg = ref(30)
const ignNoLimit = ref(false)
const ignNoData = ref(false)
const view = ref<'value' | 'limit'>('value')
const showLimits = ref(true)
const analyzed = ref(true)
const error = ref('')
watch([f1, f2], () => { analyzed.value = false; error.value = '' })
const rows = computed(() => FC_BASE.map((b, i) => {
  const rng = mulberry32(900 + f1.value * 17 + f2.value * 31 + i)
  const cells = serials.value.map((serial, si) => {
    const ate = 2.2 + i * 0.3 + (rng() - 0.5) * 0.08
    const noData = ignNoData.value ? false : si === 2 && i === 2
    const bench = noData ? null : ate * (1 + (rng() - 0.42) * 8 / 100)
    const delta = bench === null ? null : bench - ate
    const pd = bench === null || ate === 0 ? null : delta / ate * 100
    return { serial, ate, bench, delta, pd, fail: pd !== null && Math.abs(pd) > thr.value }
  })
  const lslA = Number(b[1]), uslA = Number(b[2]), lslB = Number(b[3]), uslB = Number(b[4])
  const lslDiff = lslB - lslA, uslDiff = uslB - uslA
  const lslPct = Math.abs(lslDiff) / Math.max(Math.abs(lslA), 1e-6) * 100
  const uslPct = Math.abs(uslDiff) / Math.max(Math.abs(uslA), 1e-6) * 100
  const lslFail = rule.value === 'A' ? lslDiff !== 0 : rule.value === 'B' ? lslB > lslA : lslPct > chg.value
  const uslFail = rule.value === 'A' ? uslDiff !== 0 : rule.value === 'B' ? uslB < uslA : uslPct > chg.value
  return { name: String(b[0]), lslA, uslA, lslB, uslB, lslDiff, uslDiff, lslPct, uslPct, lslFail, uslFail, unit: String(b[5]), cells }
}).filter(r => !ignNoLimit.value || (Number.isFinite(r.lslA) && Number.isFinite(r.lslB))))
const judged = computed(() => rows.value.map(r => ({ ...r, failN: r.cells.filter(c => c.fail).length, paired: r.cells.filter(c => c.bench !== null).length })))
const sum = computed(() => {
  const units = judged.value.reduce((a, r) => a + r.paired, 0)
  const over = judged.value.reduce((a, r) => a + r.failN, 0)
  const limFail = judged.value.filter(r => r.lslFail || r.uslFail).length
  return { serials: serials.value.length, items: judged.value.length, units, over, limFail, rate: units ? (1 - over / units) * 100 : 0 }
})
function analyze() {
  if (f1.value < 0 || f2.value < 0) { toast('请选择两个文件', 'warn'); return }
  if (FC_FILES[f1.value] === FC_FILES[f2.value]) { error.value = '请选择两个不同的文件'; analyzed.value = false; return }
  error.value = ''; analyzed.value = true; toast('对比分析完成（演示）')
}
function toggleSerial(value: number) {
  serials.value = serials.value.includes(value) ? serials.value.filter(x => x !== value) : [...serials.value, value].sort((a, b) => a - b).slice(0, 200)
}
</script>

<template>
  <MockFrame title="数据管理 · 文件相关性对比">
    <div class="m-toolbar">
      <select v-model="f1" class="m-select"><option :value="-1">（未选择）</option><option v-for="(f, i) in FC_FILES" :key="f" :value="i">{{ f }}（ATE / A）</option></select><span class="m-label">VS</span>
      <select v-model="f2" class="m-select"><option :value="-1">（未选择）</option><option v-for="(f, i) in FC_FILES" :key="f" :value="i">{{ f }}（Bench / B）</option></select>
      <label class="m-label">误差阈值 <input v-model.number="thr" class="m-input" style="width:58px" type="number" min="0" max="100" step="0.1"> %</label>
    </div>
    <div class="m-toolbar">
      <label class="m-label">Limit Diff 规则 <select v-model="rule" class="m-select"><option value="A">A · Diff 必须为 0</option><option value="B">B · B 的 Limit 不更紧</option><option value="C">C · 变化 ≤ x%</option></select></label>
      <label v-if="rule === 'C'" class="m-label">变化容差 <input v-model.number="chg" class="m-input" style="width:58px" type="number" min="0" max="100"> %</label>
      <label class="m-label"><input v-model="ignNoLimit" type="checkbox"> Ignore No Limit</label><label class="m-label"><input v-model="ignNoData" type="checkbox"> Ignore No Data</label>
    </div>
    <div class="m-toolbar serial-row">
      <label class="m-label">对比序列（默认前 10 颗，最多 200）<select v-model="serials" class="m-select serial-select" multiple size="5"><option v-for="n in 200" :key="n" :value="n">{{ n }}</option></select></label>
      <button class="m-btn" @click="serials = Array.from({ length: 200 }, (_, i) => i + 1)">全选</button><button class="m-btn" @click="serials = []">清空</button>
      <span class="m-label">已选 {{ serials.length }} / 共 200 颗{{ serials.length ? '' : '（仅对比 Limit）' }}</span>
    </div>
    <div class="m-toolbar"><span class="m-label">对比视图</span><button class="m-btn" :class="{ pri: view === 'value' }" @click="view = 'value'">测试值对比</button><button class="m-btn" :class="{ pri: view === 'limit' }" @click="view = 'limit'">Limit 对比</button><label v-if="view === 'value'" class="m-label"><input v-model="showLimits" type="checkbox"> 显示 Limit / 单位（Data A）</label><span class="grow"></span><button class="m-btn pri" @click="analyze">分析</button><button class="m-btn" @click="toast('对比结果 Excel 已导出（演示）')">导出 Excel</button></div>
    <div v-if="error" class="compare-error">{{ error }}</div>
    <template v-if="analyzed && !error">
      <div v-if="!serials.length" class="limit-only">没有可对比的序列，仅对比 Limit（LSL / USL Diff 与标红规则仍生效）。</div>
      <div class="m-strip six">
        <div class="sc"><div class="v">{{ sum.serials }}</div><div class="l">公共序列</div></div><div class="sc"><div class="v">{{ sum.items }}</div><div class="l">测试项</div></div><div class="sc"><div class="v">{{ sum.units }}</div><div class="l">对比单元</div></div><div class="sc"><div class="v">{{ sum.over }}</div><div class="l">超差单元</div></div><div class="sc"><div class="v">{{ sum.limFail }}</div><div class="l">Limit Diff Fail</div></div><div class="sc"><div class="v">{{ sum.rate.toFixed(2) }}%</div><div class="l">总体通过率</div></div>
      </div>
      <div class="m-table-wrap">
        <table v-if="view === 'value'" class="m-table compare-table">
          <thead><tr><th rowspan="2">Parameters</th><template v-if="showLimits"><th rowspan="2">LSL A</th><th rowspan="2">USL A</th><th rowspan="2">Unit</th></template><th rowspan="2">判定</th><th v-for="serial in serials" :key="serial" colspan="4">序列 {{ serial }}</th></tr><tr><template v-if="showLimits"><th hidden></th><th hidden></th><th hidden></th></template><th hidden></th><template v-for="serial in serials" :key="serial"><th>ATE</th><th>Bench</th><th>Delta</th><th>% Diff</th></template></tr></thead>
          <tbody><tr v-for="r in judged" :key="r.name"><td>{{ r.name }}</td><template v-if="showLimits"><td class="num">{{ r.lslA }}</td><td class="num">{{ r.uslA }}</td><td>{{ r.unit }}</td></template><td><span class="tag" :class="r.failN ? 'err' : 'ok'">{{ r.failN ? 'FAIL' : 'PASS' }}</span></td><template v-for="c in r.cells" :key="c.serial"><td class="num">{{ c.ate.toFixed(4) }}</td><td class="num">{{ c.bench === null ? '—' : c.bench.toFixed(4) }}</td><td class="num" :class="{ 'fail-cell': c.fail }">{{ c.delta === null ? '—' : c.delta.toFixed(4) }}</td><td class="num" :class="{ 'fail-cell': c.fail }">{{ c.pd === null ? '—' : c.pd.toFixed(2) + '%' }}</td></template></tr></tbody>
        </table>
        <table v-else class="m-table compare-table limit-table">
          <thead><tr><th>Parameters</th><th>LSL A</th><th>USL A</th><th>LSL B</th><th>USL B</th><th>LSL Diff</th><th>USL Diff</th><th>Unit</th><th>判定</th></tr></thead>
          <tbody><tr v-for="r in judged" :key="r.name"><td>{{ r.name }}</td><td class="num">{{ r.lslA }}</td><td class="num">{{ r.uslA }}</td><td class="num">{{ r.lslB }}</td><td class="num">{{ r.uslB }}</td><td class="num" :class="{ 'fail-cell': r.lslFail }">{{ r.lslDiff.toFixed(4) }}</td><td class="num" :class="{ 'fail-cell': r.uslFail }">{{ r.uslDiff.toFixed(4) }}</td><td>{{ r.unit }}</td><td><span class="tag" :class="r.lslFail || r.uslFail ? 'err' : 'ok'">{{ r.lslFail || r.uslFail ? 'FAIL' : 'PASS' }}</span></td></tr></tbody>
        </table>
        <div v-if="!judged.length" class="empty-cell">没有可对比的测试项</div>
      </div>
      <div class="m-foot"><span>测试值判定只看超差；Limit 判定只看 LSL / USL Diff。规则 C 为双侧相对变化容差。</span><span>选择文件后重新点「分析」。</span></div>
    </template>
    <div v-else-if="!error" class="compare-empty">选择两个文件后点击「分析」开始对比</div>
  </MockFrame>
</template>

<style scoped>
.serial-row { align-items: flex-start; }
.serial-select { min-width: 210px; }
.six { grid-template-columns: repeat(6, minmax(105px, 1fr)); }
.compare-table { min-width: 950px; }
.compare-table th { white-space: nowrap; }
.limit-table { min-width: 800px; }
.fail-cell { color: var(--intro-err) !important; background: color-mix(in srgb, var(--intro-err) 14%, transparent) !important; font-weight: 700; }
.compare-error, .limit-only { margin-bottom: 10px; padding: 9px 11px; color: var(--intro-err); background: color-mix(in srgb, var(--intro-err) 10%, var(--vp-c-bg)); border-radius: 8px; font-size: 12px; }
.limit-only { color: var(--vp-c-text-2); background: var(--vp-c-bg-soft); }
.compare-empty { padding: 36px; color: var(--vp-c-text-2); text-align: center; border: 1px dashed var(--vp-c-border); border-radius: 9px; }
.empty-cell { padding: 28px; color: var(--vp-c-text-2); text-align: center; }
@media (max-width: 700px) { .six { grid-template-columns: repeat(3, 1fr); } }
</style>
