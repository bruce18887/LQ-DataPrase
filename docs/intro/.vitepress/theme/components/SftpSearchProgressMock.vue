<script setup lang="ts">
import { computed } from 'vue'
import type { MockRun } from './sftpSearchMockData'

const props = defineProps<{ run: MockRun }>()
const emit = defineEmits<{ cancel: [] }>()
const running = computed(() => props.run.status === 'running')
const percent = computed(() => props.run.total && props.run.total > 0 ? Math.min(100, Math.round(props.run.done / props.run.total * 100)) : null)
const stageText = computed(() => ({ listing: '列目录中', scanning: '扫描中', done: '已结束' }[props.run.stage]))
const statusText = computed(() => ({ running: '搜索进行中', done: '已完成', partial: '已完成，但结果被上限截断', cancelled: '已取消', error: '搜索失败或流意外中断' }[props.run.status]))
</script>

<template>
  <section class="sp" aria-live="polite">
    <div class="m-toolbar">
      <span class="tag" :class="run.status === 'error' ? 'err' : run.status === 'partial' ? 'warn' : run.status === 'running' ? 'ok' : 'mut'">{{ run.status }} · {{ statusText }}</span>
      <b>{{ stageText }}</b><span>引擎 {{ run.engine ?? 'pending' }}</span><span>并发 {{ run.spec.workers }}</span>
      <span class="grow"></span><span>{{ run.stage === 'listing' ? '已列出' : '已扫描' }} {{ run.done }}{{ run.engine === 'grep' ? '' : ` · 候选 ${run.candidateCount}` }} · 命中 {{ run.matchCount }} · {{ run.elapsed.toFixed(1) }}s</span>
      <button v-if="running" class="m-btn danger" @click="emit('cancel')">取消搜索</button>
    </div>
    <div v-if="running && percent === null" class="sp-band" role="progressbar" aria-label="不定档进度"><i></i></div>
    <div v-else-if="running" class="sp-bar" role="progressbar" :aria-valuenow="percent"><i :style="{ width: percent + '%' }"></i><span>{{ percent }}%</span></div>
    <p v-if="run.engineReason" class="sp-note">引擎说明：{{ run.engineReason }}</p>
    <div v-if="run.incomplete" class="intro-note warn">结果不完整：已触达条目 / 候选 / 命中上限。真实结果可能更多，请缩小范围或调整上限后重搜。</div>
  </section>
</template>

<style scoped>
.sp { padding:10px 12px; border:1px solid var(--vp-c-border); border-left:4px solid var(--vp-c-brand-1); border-radius:8px; background:var(--vp-c-bg); }
.sp-note { margin:6px 0 0; color:var(--vp-c-text-2); font-size:12px; }
.sp-band,.sp-bar { position:relative; height:9px; margin-top:9px; border-radius:9px; overflow:hidden; background:var(--vp-c-bg-soft); }
.sp-band i { position:absolute; width:35%; height:100%; background:linear-gradient(90deg,transparent,var(--vp-c-brand-1),transparent); animation:sweep 1.2s ease-in-out infinite; }
.sp-bar i { display:block; height:100%; background:var(--vp-c-brand-1); }
.sp-bar span { position:absolute; right:0; top:-20px; font-size:11px; color:var(--vp-c-text-2); }
@keyframes sweep { from { transform:translateX(-110%); } to { transform:translateX(320%); } }
@media (prefers-reduced-motion:reduce) { .sp-band i { animation:none; width:100%; opacity:.5; } }
</style>
