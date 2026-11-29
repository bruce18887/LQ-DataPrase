<script setup lang="ts">
import { ref, computed } from 'vue'
import { withBase } from 'vitepress'
import { SHOTS } from '../data'
import { openLightbox } from '../useUi'
const props = defineProps<{ k: string }>()
const shot = computed(() => SHOTS[props.k])
const newFeatureCount = computed(() => new Set(
  shot.value.hs.flatMap((hotspot) => hotspot.since ? hotspot.featureIds || [] : []),
).size)
const open = ref(-1)
function bubbleStyle(h: { x: number; y: number }) {
  return {
    left: h.x + '%', top: h.y + '%',
    '--tx': h.x < 18 ? '-6%' : h.x > 82 ? '-94%' : '-50%',
  }
}
</script>

<template>
  <figure class="shot">
    <div class="shot-frame">
      <img :src="withBase(shot.src)" :width="shot.w" :height="shot.h" :alt="shot.cap"
        @click="openLightbox(withBase(shot.src), shot.cap)">
      <button v-for="(h, i) in shot.hs" :key="i" class="hs" :class="{ on: open === i, 'is-new': h.since }"
        :style="{ '--x': h.x + '%', '--y': h.y + '%' }" :aria-label="'标注 ' + (i + 1) + '：' + h.t + (h.since ? '，新功能' : '')" :aria-expanded="open === i"
        @click.stop="open = open === i ? -1 : i"><span>{{ i + 1 }}</span><span v-if="h.since" class="hs-new">NEW</span></button>
      <div v-if="open >= 0" class="hs-bubble" :class="shot.hs[open].y < 24 ? 'below' : 'above'" :style="bubbleStyle(shot.hs[open])">
        <b>{{ open + 1 }} · {{ shot.hs[open].t }}<span v-if="shot.hs[open].since" class="tag ok">NEW · {{ shot.hs[open].since }}</span></b>{{ shot.hs[open].d }}
      </div>
    </div>
    <figcaption>
      <span class="shot-kind">网页端实拍 · 合成数据</span>
      <span v-if="newFeatureCount" class="shot-new-summary"><b>NEW</b>本页新增 {{ newFeatureCount }} 项</span>
      <span>{{ shot.cap }}</span>
      <span style="opacity:.85">点击编号圆点看标注 · 点击图片放大</span>
    </figcaption>
    <ol v-if="shot.hs.length" class="shot-notes">
      <li v-for="(h, i) in shot.hs" :key="i" :class="{ on: open === i }">
        <button type="button" class="shot-note" :aria-expanded="open === i" @click="open = open === i ? -1 : i">
          <span class="n">{{ i + 1 }}</span><span><b>{{ h.t }}</b><span v-if="h.since" class="tag ok shot-note-new">NEW</span> — {{ h.d }}</span>
        </button>
      </li>
    </ol>
  </figure>
</template>