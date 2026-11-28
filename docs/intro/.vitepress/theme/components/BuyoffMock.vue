<script setup lang="ts">
import { ref, computed } from 'vue'
import MockFrame from './MockFrame.vue'
import { GG_FILES } from '../data'
import { toast } from '../useUi'

const roles = ref<Record<string, string>>({ FT: 'DEMO_FT_LOTD.csv', QA1: 'DEMO_FT_LOTC.csv', QA2: '' })
const onlyBin1 = ref(false)
const loading = ref(false)
const analysis = ref(false)
const generated = ref(false)
const assigned = computed(() => Object.values(roles.value).filter(Boolean))
const roleLabels: Record<string, string> = { FT: 'FT（工厂测试）', QA1: 'QA1（质量检测1）', QA2: 'QA2（质量检测2）' }
const paramSets: Record<string, string[]> = {
  'DEMO_FT_LOTD.csv': ['RCONT_01', 'VREF_TRIM', 'IBIAS_TRIM', 'OSC_CAL', 'DAC_GAIN'],
  'DEMO_FT_LOTC.csv': ['RCONT_01', 'VREF_TRIM', 'IBIAS_TRIM', 'OSC_CAL', 'ADC_OFF'],
  'DEMO_FT_LOTB.csv': ['RCONT_01', 'VREF_TRIM', 'IBIAS_TRIM', 'OSC_CAL', 'TEMP_SENS'],
  'DEMO_FT_LOTA.csv': ['RCONT_01', 'VREF_TRIM', 'IBIAS_TRIM', 'OSC_CAL', 'PLL_LOCK'],
}
const common = computed(() => {
  const sets = assigned.value.map(f => paramSets[f] || [])
  return sets.length ? sets[0].filter(p => sets.every(s => s.includes(p))) : []
})
const specific = computed(() => assigned.value.flatMap(f => (paramSets[f] || []).filter(p => !common.value.includes(p))))
function pick(role: string, value: string) {
  for (const key of Object.keys(roles.value)) if (key !== role && roles.value[key] === value && value) roles.value[key] = ''
  roles.value[role] = value; analysis.value = false; generated.value = false
}
function analyze() {
  if (assigned.value.length < 2) { toast('请至少分配 2 个文件', 'warn'); return }
  loading.value = true
  setTimeout(() => { loading.value = false; analysis.value = true; toast(`找到 ${common.value.length} 个共同测试项（演示）`) }, 180)
}
function generate() {
  if (assigned.value.length < 2) { toast('请至少分配 2 个文件', 'warn'); return }
  if (!common.value.length) { toast('没有共同数值测试项，无法生成 Buyoff Form', 'err'); return }
  loading.value = true
  setTimeout(() => { loading.value = false; generated.value = true; toast('Buyoff Form 已生成并直接下载 buyoff_form.xlsx（演示）') }, 180)
}
</script>

<template>
  <MockFrame title="数据管理 · Buyoff Form 生成">
    <p class="section-desc">为每个文件分配 FT / QA1 / QA2 角色，生成对比分析报表。至少分配 2 个文件，不要求三角色齐全。</p>
    <h4>角色分配</h4>
    <div class="slotgrid buyoff-roles"><div v-for="(label, key) in roleLabels" :key="key" class="slot"><div class="sl">{{ label }}<button v-if="roles[key]" class="m-btn tiny" @click="pick(key, '')">清空</button></div><select :value="roles[key]" class="m-select" @change="pick(key, ($event.target as HTMLSelectElement).value)"><option value="">（未分配）</option><option v-for="f in GG_FILES" :key="f" :value="f" :disabled="Object.entries(roles).some(([r, v]) => r !== key && v === f)">{{ f }}</option></select></div></div>
    <div class="m-toolbar"><label class="m-label"><input v-model="onlyBin1" type="checkbox"> 只选择 Bin1 数据</label><span class="m-label">默认 false · 仅作用于生成表单</span><span class="grow"></span><button class="m-btn" :disabled="assigned.length < 2 || loading" @click="analyze">分析共同测试项</button><button class="m-btn pri" :disabled="assigned.length < 2 || loading" @click="generate">生成 Buyoff Form</button></div>
    <div v-if="assigned.length < 2" class="empty-state">请至少为两个角色分配文件。当前角色文件互斥，可从下拉中清空后重新分配。</div>
    <template v-if="analysis">
      <h4>测试项分析</h4>
      <div class="count-grid"><div><span>共同测试项</span><b class="ok-text">{{ common.length }}</b></div><div><span>部分共有项</span><b class="warn-text">{{ specific.length }}</b></div><div><span>独有测试项</span><b class="info-text">{{ specific.length }}</b></div><div><span>文件数</span><b>{{ assigned.length }}</b></div></div>
      <div class="analysis-detail"><b>共同测试项 ({{ common.length }})</b><div class="chips"><span v-for="p in common" :key="p" class="tag ok">{{ p }}</span></div></div>
      <div class="analysis-detail"><b>文件特有测试项</b><details v-for="f in assigned" :key="f"><summary>{{ f }}（{{ (paramSets[f] || []).filter(p => !common.includes(p)).length }}）</summary><span v-for="p in (paramSets[f] || []).filter(p => !common.includes(p))" :key="p" class="tag info">{{ p }}</span></details></div>
      <p class="section-note">发布版计数：共同项为数值列交集；「部分共有项」与「独有测试项」都等于各文件 file_specific 项次之和，不是两个独立集合。</p>
    </template>
    <template v-if="generated">
      <h4>生成结果 · 已下载 xlsx</h4>
      <div class="workbook-preview"><div class="sheet-title">Buyoff data</div><div class="stat-row head"><span>Parameters</span><span>Test Name</span><span v-for="p in common" :key="p">{{ p }}</span></div><div v-for="role in ['FT', 'QA1', 'QA2'].filter(r => roles[r])" :key="role" class="role-block"><b>{{ role }}</b><span>Lower Limit / Upper Limit</span><span>Min / Max / Range</span><span>Mean / STD</span><span>Mean±3*STD / Mean±6*STD</span><span>Ca / Cp / Cpk</span></div><div class="result-block"><b>Result</b><span>FT Lower Limit - QA Lower Limit</span><span>QA Upper Limit - FT Upper Limit</span><span>(QA Mean - FT Mean) / QA Range</span><span>Comments</span></div></div>
      <p class="section-note">单张工作表；每个已分配角色 14 行统计，Result 含上下限差、QA 均值偏差与 Comments，C6 起冻结窗格。</p>
    </template>
    <div class="m-foot"><span>限值缺失、公差为 0 或 STD 为 0 时，相关能力指数可能显示 N/A。</span><span>生成成功直接下载；所有操作仅限当前用户。</span></div>
  </MockFrame>
</template>

<style scoped>
.section-desc { color: var(--vp-c-text-2); font-size: 12px; }
.slotgrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.slot { min-width: 0; padding: 10px; background: var(--vp-c-bg-soft); border: 1px solid var(--vp-c-border); border-radius: 9px; }
.sl { display: flex; justify-content: space-between; gap: 5px; margin-bottom: 7px; color: var(--vp-c-text-2); font-size: 11px; font-weight: 700; }
.slot .m-select { width: 100%; }
.empty-state { margin: 14px 0; padding: 22px; color: var(--vp-c-text-2); text-align: center; border: 1px dashed var(--vp-c-border); border-radius: 9px; }
.count-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
.count-grid > div { display: grid; gap: 5px; padding: 10px; background: var(--vp-c-bg-soft); border: 1px solid var(--vp-c-border); border-radius: 8px; }
.count-grid span { color: var(--vp-c-text-2); font-size: 11px; }
.count-grid b { font-size: 18px; }
.ok-text { color: var(--intro-ok); }
.warn-text { color: var(--intro-warn); }
.info-text { color: var(--vp-c-brand-1); }
.analysis-detail { margin-bottom: 10px; padding: 10px; background: var(--vp-c-bg-soft); border-radius: 8px; }
.analysis-detail details { margin-top: 8px; color: var(--vp-c-text-2); font-size: 12px; }
.analysis-detail summary { cursor: pointer; }
.workbook-preview { overflow-x: auto; border: 1px solid var(--vp-c-border); border-radius: 8px; }
.sheet-title { padding: 8px 10px; color: var(--vp-c-brand-1); background: var(--vp-c-bg-soft); font-weight: 700; }
.stat-row, .role-block, .result-block { display: flex; flex-wrap: wrap; gap: 8px; min-width: 650px; padding: 8px 10px; border-top: 1px solid var(--vp-c-border); font-size: 11px; }
.stat-row.head { color: var(--vp-c-text-2); background: var(--vp-c-bg-soft); font-weight: 700; }
.role-block b, .result-block b { width: 55px; color: var(--vp-c-brand-1); }
.section-note { color: var(--vp-c-text-3); font-size: 11px; }
@media (max-width: 700px) { .slotgrid, .count-grid { grid-template-columns: repeat(2, 1fr); } }
</style>
