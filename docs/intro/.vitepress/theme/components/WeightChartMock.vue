<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { WeightGroup, WeightSeries } from './weightDemoData'
import { cssVar, svgEl } from '../charts'
import { useThemeRedraw } from '../useUi'

const props = defineProps<{ group: WeightGroup; showMean: boolean; showLegend: boolean; visibleSlots: number[] }>()
const el = ref<SVGSVGElement | null>(null)
const palette = ['--vp-c-brand-1', '--intro-info', '--intro-violet', '--intro-warn']
const dashes = ['', '6 3', '1.5 3', '7 3 1 3']
const selected = computed(() => props.group.series.filter((_, i) => props.visibleSlots.includes(i)))
const codeMax = computed(() => Math.max(0, ...props.group.series.map(s => s.values.length - 1)))
const drawn = computed(() => [...selected.value, ...(props.showMean ? [props.group.mean] : [])])
function draw() {
  const svg = el.value
  if (!svg) return
  while (svg.firstChild) svg.removeChild(svg.firstChild)
  const values = drawn.value.flatMap(s => s.values).filter((v): v is number => v != null)
  let lo = values.length ? Math.min(...values) : 0
  let hi = values.length ? Math.max(...values) : 1
  const pad = (hi - lo) * 0.12 || 1
  lo -= pad; hi += pad
  const X = (i: number) => 12 + i / Math.max(1, codeMax.value) * 236
  const Y = (v: number) => 10 + (1 - (v - lo) / (hi - lo)) * 150
  svg.appendChild(svgEl('line', { x1: 12, x2: 248, y1: 160, y2: 160, stroke: cssVar('--vp-c-border') }))
  svg.appendChild(svgEl('line', { x1: 12, x2: 12, y1: 10, y2: 160, stroke: cssVar('--vp-c-border') }))
  const color = cssVar(palette[props.group.index % palette.length])
  drawn.value.forEach((series: WeightSeries) => {
    const isMean = series === props.group.mean
    let path = ''
    let open = false
    series.values.forEach((v, code) => {
      if (v == null) { open = false; return }
      path += `${open ? 'L' : 'M'}${X(code).toFixed(1)} ${Y(v).toFixed(1)} `
      open = true
    })
    const within = props.group.series.indexOf(series)
    const node = svgEl('path', {
      d: path, fill: 'none', stroke: isMean ? cssVar('--vp-c-text-2') : color,
      'stroke-width': isMean ? 1.4 : 1.7,
      'stroke-dasharray': isMean ? '4 3' : dashes[within % dashes.length] || 'none',
    })
    const title = svgEl('title', {})
    title.textContent = `${series.name}：${series.values.map((v, code) => `${code}=${v ?? '缺测'}`).join('，')}`
    node.appendChild(title); svg.appendChild(node)
    if (!isMean) series.values.forEach((v, code) => {
      if (v != null) svg.appendChild(svgEl('circle', { cx: X(code), cy: Y(v), r: 2.1, fill: color }))
    })
  })
}
function redraw() { draw() }
watch([drawn, () => props.visibleSlots, codeMax], redraw, { deep: true })
useThemeRedraw(redraw)
onMounted(draw)
</script>

<template>
  <article class="wc">
    <header><i :style="{ background: `var(${palette[group.index % palette.length]})` }"></i><b :title="group.name">{{ group.name }}</b><span>{{ selected.length }}/{{ group.series.length }} 系列{{ showMean ? ' + 均值' : '' }} · {{ codeMax + 1 }} Code</span></header>
    <div class="wc-body"><svg ref="el" viewBox="0 0 260 174" role="img" :aria-label="`${group.name} 权重曲线`"></svg></div>
    <div v-if="showLegend" class="wc-legend"><span v-for="s in selected" :key="s.sourceIndex"><i :style="{ borderTopColor: `var(${palette[group.index % palette.length]})`, borderTopStyle: ['solid','dashed','dotted','dashed'][group.series.indexOf(s) % 4] }"></i>{{ group.name }}{{ group.series.length > 1 ? `_${group.series.indexOf(s) + 1}` : '' }}</span><span v-if="showMean"><i class="mean"></i>均值</span></div>
  </article>
</template>

<style scoped>
.wc { min-width:0; border:1px solid var(--vp-c-border); border-radius:10px; background:var(--vp-c-bg); overflow:hidden; }
.wc header { display:flex; align-items:center; gap:7px; padding:8px 10px; border-bottom:1px solid var(--vp-c-border); font-size:12px; }
.wc header i { width:8px; height:8px; border-radius:2px; }
.wc header b { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.wc header span { margin-left:auto; color:var(--vp-c-text-2); white-space:nowrap; }
.wc-body { padding:4px 8px; }
.wc-body svg { display:block; width:100%; height:190px; }
.wc-legend { display:flex; flex-wrap:wrap; gap:6px 12px; padding:0 10px 9px; color:var(--vp-c-text-2); font-size:11px; }
.wc-legend span { display:inline-flex; align-items:center; gap:5px; }
.wc-legend i { width:18px; border-top-width:2px; }
.wc-legend i.mean { border-top-color:var(--vp-c-text-2); border-top-style:dashed; }
</style>
