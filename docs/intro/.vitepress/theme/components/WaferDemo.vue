<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import { WF_DIES } from '../data'
import { svgEl, cssVar } from '../charts'
import { useThemeRedraw } from '../useUi'
const mode = ref('pf')
const zone = ref(false)
const notch = ref(true)
const svg = ref<SVGSVGElement | null>(null)
/** 演示固定使用一份合成参数；发布版晶圆工具条没有参数选择器。 */
const demoParam = 1
const dies = computed(() => WF_DIES.map((d, i) => ({ ...d, val: d.val + demoParam * 0.15 * Math.sin(i), fail: d.fail || (demoParam === 2 && d.r > 0.8 && i % 5 === 0) })))
const zones = computed(() => [['中心区', 0, 1 / 3], ['中间区', 1 / 3, 2 / 3], ['边缘区', 2 / 3, 1.01]].map(z => {
  const ds = dies.value.filter(d => d.r >= z[1] && d.r < z[2])
  const pass = ds.filter(d => !d.fail).length
  return { name: z[0], n: ds.length, pass, y: ds.length ? (pass / ds.length) * 100 : null }
}))
const insight = computed(() => {
  const ys = zones.value.map(z => z.y)
  if (ys.some(y => y == null)) return '三环带数据不完整，暂不生成径向梯度结论'
  const values = ys as number[]
  const range = Math.max(...values) - Math.min(...values)
  const total = dies.value.length, pass = dies.value.filter(d => !d.fail).length
  return `${total} die / ${pass} Pass / 良率 ${((pass / total) * 100).toFixed(1)}% · 三环带良率 ${Math.min(...values).toFixed(1)}% ~ ${Math.max(...values).toFixed(1)}%，极差 ${range.toFixed(1)} 个百分点 → ${range < 0.5 ? '无径向梯度' : '存在径向梯度'}`
})
function zoneColor(d: { r: number }) {
  return d.r < 1 / 3 ? cssVar('--intro-ok') : d.r < 2 / 3 ? cssVar('--intro-warn') : cssVar('--intro-err')
}
function color(d: { fail: boolean; site: number; bin: number; val: number; r: number }) {
  if (zone.value) return zoneColor(d)
  if (mode.value === 'pf') return d.fail ? cssVar('--intro-err') : cssVar('--intro-ok')
  if (mode.value === 'site') return [cssVar('--vp-c-brand-1'), cssVar('--intro-info'), cssVar('--intro-violet'), cssVar('--intro-warn')][d.site - 1]
  if (mode.value === 'bin') return d.bin === 1 ? cssVar('--intro-ok') : d.bin === 2 ? cssVar('--intro-err') : d.bin === 3 ? cssVar('--intro-warn') : cssVar('--intro-violet')
  const t = Math.max(0, Math.min(1, (d.val - 1.8) / 1.8))
  return `color-mix(in srgb, ${cssVar('--intro-err')} ${Math.round(t * 100)}%, ${cssVar('--vp-c-brand-1')})`
}
function draw() {
  const el = svg.value
  if (!el) return
  while (el.firstChild) el.removeChild(el.firstChild)
  if (notch.value && !zone.value) {
    el.appendChild(svgEl('circle', { cx: 160, cy: 160, r: 146, fill: 'none', stroke: cssVar('--vp-c-text-2'), 'stroke-width': 1.4 }))
    el.appendChild(svgEl('path', { d: 'M152 306 L160 296 L168 306 Z', fill: cssVar('--vp-c-text-2') }))
  }
  if (zone.value) for (const t of [1 / 3, 2 / 3]) el.appendChild(svgEl('circle', { cx: 160, cy: 160, r: 138 * t, fill: 'none', stroke: cssVar('--vp-c-text-2'), 'stroke-width': 1, 'stroke-dasharray': '4 4', opacity: 0.7 }))
  for (const d of dies.value) el.appendChild(svgEl('rect', { x: d.x - 5.5, y: d.y - 5.5, width: 11, height: 11, rx: 2, fill: color(d), opacity: 0.92 }))
}
watch([mode, zone, notch], draw)
onMounted(draw)
useThemeRedraw(draw)
defineExpose({ redraw: draw })
</script>

<template>
  <div class="intro-note" style="border-left-color:var(--vp-c-border);background:var(--vp-c-bg);padding:16px">
    <div style="margin-bottom:10px"><b>演示专属控制</b> · 合成 die 阵只用于解释着色与环带。发布版没有晶圆参数选择器，也没有点击下钻；参数值模式在此使用固定合成参数。</div>
    <div class="demo-controls">
      <label>着色 <select v-model="mode"><option value="pf">判定结果</option><option value="site">Site</option><option value="bin">Bin</option><option value="val">参数值</option></select></label>
      <label><input type="checkbox" v-model="zone"> 三环分区</label>
      <label><input type="checkbox" v-model="notch"> 边界圆 + Notch</label>
    </div>
    <div class="wafer-flex">
      <svg ref="svg" viewBox="0 0 320 320" class="demo-svg" role="img" aria-label="交互演示晶圆图：四种着色与三环分区"></svg>
      <div>
        <div class="m-table-wrap">
          <table class="m-table">
            <thead><tr><th>环带</th><th>die</th><th>Pass</th><th>良率</th></tr></thead>
            <tbody><tr v-for="z in zones" :key="z.name"><td>{{ z.name }}</td><td class="num">{{ z.n }}</td><td class="num">{{ z.pass }}</td><td class="num">{{ z.y == null ? '-' : z.y.toFixed(1) + '%' }}</td></tr></tbody>
          </table>
        </div>
        <div class="intro-note" style="margin-top:12px"><b>{{ insight }}</b></div>
        <div class="m-foot">三环带表常驻，发布版阈值为极差 &lt;0.5 个百分点；环带与 die 均不可点击下钻。分区模式覆盖着色，数据筛选不影响晶圆图。</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wafer-flex > * {
  min-width: 0;
}
</style>
