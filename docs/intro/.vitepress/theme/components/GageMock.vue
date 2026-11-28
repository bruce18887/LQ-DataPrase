<script setup lang="ts">
import { ref, computed } from 'vue'
import MockFrame from './MockFrame.vue'
import { GG_FILES } from '../data'
import { toast, mulberry32 } from '../useUi'

const slots = ref<string[]>(['DEMO_FT_LOTA.csv', 'DEMO_FT_LOTB.csv', '', '', '', '', '', ''])
const onlyBin1 = ref(false)
const ignoreNoLimit = ref(false)
const loading = ref(false)
const progress = ref(0)
const out = ref<{ site: number; file: string; m: number; s: number; range: number }[] | null>(null)
const error = ref('')
const assigned = computed(() => slots.value.map((file, i) => ({ file, site: i + 1 })).filter(x => x.file))
function clearSlot(i: number) { slots.value[i] = ''; out.value = null }
function gen() {
  if (assigned.value.length < 2) { toast('请至少分配 2 个 Site 文件', 'warn'); return }
  error.value = ''; loading.value = true; progress.value = 0; out.value = null
  let tick = 0
  const timer = setInterval(() => {
    tick++; progress.value = Math.min(100, tick * 20)
    if (progress.value >= 100) {
      clearInterval(timer); loading.value = false
      out.value = assigned.value.map(x => {
        const rng = mulberry32(500 + x.site * 7)
        const m = 2.2 + (rng() - 0.5) * 0.1, s = 0.05 + rng() * 0.06
        return { site: x.site, file: x.file, m, s, range: s * 5.2 }
      })
      toast('Gage Summary 已生成并直接下载 gage_summary.xlsx（演示）')
    }
  }, 90)
}
</script>

<template>
  <MockFrame title="数据管理 · Gage Summary 生成">
    <p class="section-desc">为 8 个 Site 槽位分配文件：每个槽位固定对应工位编号，仅导出该工位的数据，生成多 Site 统计对比报表。</p>
    <h4>Site 槽位分配 (_S1 ~ _S8)</h4>
    <div class="slotgrid"><div v-for="(file, i) in slots" :key="i" class="slot"><div class="sl">Site {{ i + 1 }} (_S{{ i + 1 }})<button v-if="file" class="m-btn tiny" @click="clearSlot(i)">清空</button></div><select v-model="slots[i]" class="m-select"><option value="">（空 / 清空）</option><option v-for="f in GG_FILES" :key="f" :value="f">{{ f }}</option></select></div></div>
    <div v-if="assigned.length" class="assigned-summary"><b>已分配摘要</b><span v-for="x in assigned" :key="x.site">Site {{ x.site }} (_S{{ x.site }})：{{ x.file }}</span></div>
    <div class="m-toolbar"><label class="m-label"><input v-model="onlyBin1" type="checkbox"> 只选择 Bin1 数据</label><label class="m-label"><input v-model="ignoreNoLimit" type="checkbox"> 忽略无 Limit 测试项</label><span class="grow"></span><button class="m-btn pri" :disabled="assigned.length < 2 || loading" @click="gen">{{ loading ? `生成中 ${progress}%` : '生成 Gage Summary' }}</button></div>
    <div v-if="loading" class="progress"><i :style="{ width: `${progress}%` }"></i></div>
    <div v-if="error" class="state-error">{{ error }}</div>
    <div v-if="!assigned.length && !out" class="empty-state">尚未分配 Site 文件。至少为两个槽位选择文件后才能生成。</div>
    <template v-if="out">
      <h4>生成结果 · 已下载 xlsx</h4>
      <div class="sheet-list"><span class="tag ok">Summary</span><span v-for="r in out" :key="r.site" class="tag">{{ r.file.replace('.csv', '') }}_S{{ r.site }}</span></div>
      <div class="m-table-wrap"><table class="m-table"><thead><tr><th>Site</th><th>文件</th><th>N</th><th>Mean</th><th>STD</th><th>Min</th><th>Max</th><th>CPK</th></tr></thead><tbody><tr v-for="r in out" :key="r.site"><td>_S{{ r.site }}</td><td>{{ r.file }}</td><td class="num">100</td><td class="num">{{ r.m.toFixed(4) }}</td><td class="num">{{ r.s.toFixed(4) }}</td><td class="num">{{ (r.m - r.range / 2).toFixed(4) }}</td><td class="num">{{ (r.m + r.range / 2).toFixed(4) }}</td><td class="num">1.42</td></tr></tbody></table></div>
      <p class="section-note">上表是 Site 分配数据预览；真实 Summary 还含 Repeatibility、Reproducibility、R&R、R&R%、Fail Level、Comments 与 Average 行。每个文件_Site 工作表为 RawData。</p>
    </template>
    <div class="m-foot"><span>同一文件可复用到不同槽位；同一文件 + Site 不可重复。</span><span>两个过滤默认均为 false；生成成功直接下载，无单独下载按钮。</span></div>
  </MockFrame>
</template>

<style scoped>
.section-desc { color: var(--vp-c-text-2); font-size: 12px; }
.slotgrid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 9px; }
.slot { min-width: 0; padding: 9px; background: var(--vp-c-bg-soft); border: 1px solid var(--vp-c-border); border-radius: 9px; }
.sl { display: flex; justify-content: space-between; gap: 6px; margin-bottom: 6px; color: var(--vp-c-text-2); font-size: 11px; font-weight: 700; }
.slot .m-select { width: 100%; }
.assigned-summary { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; padding: 9px 11px; background: var(--vp-c-bg-soft); border-radius: 8px; font-size: 11px; }
.assigned-summary span { color: var(--vp-c-text-2); }
.progress { height: 8px; overflow: hidden; background: var(--vp-c-border); border-radius: 9px; }
.progress i { display: block; height: 100%; background: var(--vp-c-brand-1); transition: width .1s; }
.empty-state, .state-error { margin: 14px 0; padding: 22px; color: var(--vp-c-text-2); text-align: center; border: 1px dashed var(--vp-c-border); border-radius: 9px; }
.state-error { color: var(--intro-err); }
.sheet-list { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 9px; }
.section-note { color: var(--vp-c-text-3); font-size: 11px; }
@media (max-width: 760px) { .slotgrid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
