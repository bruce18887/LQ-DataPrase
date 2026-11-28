<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import SftpSearchCriteriaMock from './SftpSearchCriteriaMock.vue'
import SftpSearchProgressMock from './SftpSearchProgressMock.vue'
import SftpSearchResultsMock from './SftpSearchResultsMock.vue'
import { cloneSpec, DEFAULT_SPEC, scan, type MockRun, type SearchSpec } from './sftpSearchMockData'
import { toast } from '../useUi'

type Preset = { id: number; name: string; spec: SearchSpec }
const spec = ref(cloneSpec(DEFAULT_SPEC))
const currentPath = ref('/home/datalogs/2026Q4/LOTC')
const presets = ref<Preset[]>([{ id: 1, name: '内容排查', spec: cloneSpec(DEFAULT_SPEC) }])
const initial = scan(DEFAULT_SPEC)
const runs = ref<MockRun[]>([{
  id: 1, spec: cloneSpec(DEFAULT_SPEC), status: 'done', stage: 'done', done: initial.candidates.length,
  total: null, candidates: initial.candidates, candidateCount: initial.candidates.length,
  matches: initial.matches, matchCount: initial.matches.length, engine: initial.engine,
  engineReason: initial.reason, incomplete: initial.incomplete, elapsed: 1.8,
}])
const activeId = ref(1)
const pickedId = ref<number | null>(1)
const cooldown = ref(false)
const pageTransfer = ref<'download' | 'parse' | null>(null)
let nextId = 2
let timer: ReturnType<typeof setInterval> | null = null
let transferTimer: ReturnType<typeof setTimeout> | null = null
let cooldownTimer: ReturnType<typeof setTimeout> | null = null

const active = computed(() => runs.value.find(r => r.id === activeId.value) ?? null)
const running = computed(() => runs.value.some(r => r.status === 'running'))
const canStart = computed(() => !running.value && !cooldown.value)
const actionsDisabled = computed(() => running.value || cooldown.value || !!pageTransfer.value)
const finishedCount = computed(() => runs.value.filter(r => r.status !== 'running').length)

function broadcast() { window.dispatchEvent(new CustomEvent('intro:sftp-search-state', { detail: running.value })) }
function normalize(s: SearchSpec): SearchSpec {
  const bounded = (v: number | null, fallback: number, lo: number, hi: number) => {
    const raw: unknown = v
    const n = raw == null || raw === '' || !Number.isFinite(Number(raw)) ? fallback : Number(raw)
    return Math.min(hi, Math.max(lo, n))
  }
  return { ...cloneSpec(s), workers: bounded(s.workers, 4, 1, 8), maxDepth: bounded(s.maxDepth, 2, 1, 64), timeout: s.timeout == null ? null : bounded(s.timeout, 600, 30, 3600), maxEntries: s.maxEntries == null ? null : bounded(s.maxEntries, 200000, 1, 500000), maxCandidates: s.maxCandidates == null ? null : bounded(s.maxCandidates, 5000, 1, 50000), maxMatches: s.maxMatches == null ? null : bounded(s.maxMatches, 2000, 1, 20000), matchesPerFile: s.matchesPerFile == null ? null : bounded(s.matchesPerFile, 1, 1, 20), columnRows: bounded(s.columnRows, 10, 1, 50) }
}
function start(raw: SearchSpec) {
  if (!canStart.value) return
  const next = normalize(raw)
  const result = scan(next)
  const run = reactive<MockRun>({
    id: nextId++, spec: next, status: 'running', stage: 'listing', done: 0, total: null,
    candidates: [], candidateCount: 0, matches: [], matchCount: 0, engine: null,
    engineReason: '', incomplete: false, elapsed: 0,
  })
  runs.value.unshift(run)
  while (runs.value.length > 20) runs.value.pop()
  activeId.value = run.id; pickedId.value = run.id
  broadcast()
  timer = setInterval(() => {
    run.elapsed += 0.2
    if (run.stage === 'listing' && run.elapsed >= 0.4) {
      run.stage = 'scanning'; run.engine = result.engine; run.engineReason = result.reason
      run.candidates = result.candidates; run.candidateCount = result.candidates.length
      if (!result.candidates.length && result.engine !== 'grep') {
        if (timer) clearInterval(timer)
        timer = null; run.stage = 'done'; run.total = null; run.status = result.incomplete ? 'partial' : 'done'
        broadcast(); return
      }
      run.total = result.engine === 'grep' ? null : Math.max(1, result.candidates.length); run.done = 0
    } else if (run.stage === 'scanning' && run.engine === 'grep') {
      if (run.elapsed < 1.2) return
      if (timer) clearInterval(timer)
      timer = null; run.stage = 'done'; run.matches = result.matches; run.matchCount = result.matches.length
      run.incomplete = result.incomplete; run.status = result.incomplete ? 'partial' : 'done'; broadcast()
    } else if (run.stage === 'scanning') {
      run.done = Math.min(run.total ?? 0, run.done + 1)
      if (run.done < (run.total ?? 0)) return
      if (timer) clearInterval(timer)
      timer = null
      run.stage = 'done'; run.total = null; run.matches = result.matches; run.matchCount = result.matches.length
      run.incomplete = result.incomplete; run.status = result.incomplete ? 'partial' : 'done'
      broadcast()
    }
  }, 200)
}
function cancelRun(run: MockRun | null | undefined) {
  if (!run || run.status !== 'running') return
  run.status = 'cancelled'; run.stage = 'done'; run.total = null
  if (timer) clearInterval(timer)
  timer = null; cooldown.value = true; broadcast()
  cooldownTimer = setTimeout(() => { cooldown.value = false }, 1200)
  toast('已取消；后端收尾期间不能立即开始下一次搜索')
}
function cancel() { cancelRun(active.value) }
function cancelRunning() { cancelRun(runs.value.find(r => r.status === 'running')) }
function rerun() { if (active.value) start(active.value.spec) }
function clearFinished() {
  runs.value = runs.value.filter(r => r.status === 'running')
  if (!runs.value.find(r => r.id === activeId.value)) activeId.value = runs.value[0]?.id ?? 0
  pickedId.value = activeId.value || null
}
function savePreset(name: string) {
  const old = presets.value.find(p => p.name === name)
  if (old) old.spec = cloneSpec(spec.value)
  else if (presets.value.length >= 50) return toast('每用户最多保存 50 个预设', 'warn')
  else presets.value.push({ id: Date.now(), name, spec: cloneSpec(spec.value) })
  toast(old ? `已覆盖预设「${name}」` : `已保存预设「${name}」`)
}
function deletePreset(id: number) {
  const hit = presets.value.find(p => p.id === id)
  presets.value = presets.value.filter(p => p.id !== id)
  if (hit) toast(`已删除预设「${hit.name}」；当前搜索条件不变`)
}
function addRoot(path: string) {
  currentPath.value = path
  if (path.startsWith('/') && !spec.value.roots.includes(path)) spec.value = { ...spec.value, roots: [...spec.value.roots, path] }
}
function transfer(paths: string[], parse: boolean) {
  if (!paths.length || actionsDisabled.value) return
  pageTransfer.value = parse ? 'parse' : 'download'
  transferTimer = setTimeout(() => {
    toast(parse ? `已导入并解析 ${paths.length}/${paths.length} 个文件（批次: DEMO_SEARCH）` : paths.length === 1 ? `已按 single 注册 ${paths[0].split('/').pop()}` : `已按 single 注册 ${paths.length} 个文件`)
    pageTransfer.value = null
  }, 700)
}

function onRoot(e: Event) { addRoot((e as CustomEvent).detail) }

onMounted(() => window.addEventListener('intro:sftp-root', onRoot))
onBeforeUnmount(() => {
  window.removeEventListener('intro:sftp-root', onRoot)
  if (timer) clearInterval(timer); if (transferTimer) clearTimeout(transferTimer); if (cooldownTimer) clearTimeout(cooldownTimer)
  window.dispatchEvent(new CustomEvent('intro:sftp-search-state', { detail: false }))
})
</script>

<template>
  <MockFrame title="SFTP 搜索 · 已发布版本" id="sftp-search">
    <div class="m-toolbar ss-top"><span class="tag ok">已连接（演示）</span><span class="ss-note">范围 → 过滤 → 命中 · 搜索流跨页面常驻</span><span class="grow"></span><button v-if="running" class="m-btn danger" @click="cancelRunning">取消搜索</button><button class="m-btn" @click="document.getElementById('sftp-browser')?.scrollIntoView({ behavior: 'smooth' })">返回浏览器</button></div>
    <SftpSearchCriteriaMock :spec="spec" :presets="presets" :current-path="currentPath" :can-run="canStart" @update:spec="spec = $event" @run="start(spec)" @save-preset="savePreset" @delete-preset="deletePreset" @load="spec = cloneSpec($event)" />
    <template v-if="active">
      <SftpSearchProgressMock :run="active" @cancel="cancel" />
      <SftpSearchResultsMock :run="active" :actions-disabled="actionsDisabled" @download="paths => transfer(paths, false)" @parse="paths => transfer(paths, true)" />
    </template>
    <div v-else class="intro-note">还没有搜索记录：先加搜索目录，再点「搜索」。</div>
    <div class="m-toolbar ss-history">
      <b>本会话运行</b>
      <select v-model="pickedId" class="m-select" aria-label="选择一次运行" @change="activeId = Number(pickedId)"><option :value="null">选择一次运行</option><option v-for="r in runs" :key="r.id" :value="r.id">#{{ r.id }} {{ r.spec.mode }} · {{ r.status }} · 命中 {{ r.matchCount }}</option></select>
      <button class="m-btn" :disabled="!active || !canStart" @click="rerun">再搜一次</button>
      <button class="m-btn" :disabled="!finishedCount" @click="clearFinished">清除已结束</button>
      <span class="ss-note">保留最近 20 条；切页搜索照跑，运行中的条目不会被清除。</span>
    </div>
    <p v-if="pageTransfer" class="ss-note">{{ pageTransfer === 'parse' ? '下载并解析' : '下载' }}进行中，结果操作暂时互斥…</p>
  </MockFrame>
</template>

<style scoped>
.ss-top { margin:0 0 8px; }
.ss-note { color:var(--vp-c-text-2); font-size:12px; }
.ss-history { margin-top:10px; padding-top:9px; border-top:1px dashed var(--vp-c-border); }
</style>
