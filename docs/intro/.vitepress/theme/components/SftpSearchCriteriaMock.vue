<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SearchSpec } from './sftpSearchMockData'
import { toast } from '../useUi'

const props = defineProps<{ spec: SearchSpec; presets: { id: number; name: string; spec: SearchSpec }[]; currentPath: string; canRun: boolean }>()
const emit = defineEmits<{ 'update:spec': [SearchSpec]; run: []; 'save-preset': [string]; 'delete-preset': [number]; load: [SearchSpec] }>()
const collapsed = ref(false)
const advanced = ref(false)
const presetId = ref<number | null>(null)
const presetName = ref('')
const rootDraft = ref('')
const pruneDraft = ref('')
const error = ref('')

function patch(value: Partial<SearchSpec>) { emit('update:spec', { ...props.spec, ...value }) }
function addRoot() {
  const value = rootDraft.value.trim()
  if (!value || props.spec.roots.includes(value)) return
  if (!value.startsWith('/') || value.split('/').includes('..')) return toast('搜索目录必须是绝对路径，且不能含 .. 段', 'warn')
  if (props.spec.roots.length >= 20) return toast('搜索目录最多 20 条', 'warn')
  patch({ roots: [...props.spec.roots, value] }); rootDraft.value = ''
}
function addPrune() {
  const value = pruneDraft.value.trim()
  if (value && !props.spec.prunes.includes(value)) patch({ prunes: [...props.spec.prunes, value] })
  pruneDraft.value = ''
}
function pickPreset() {
  const hit = props.presets.find(p => p.id === presetId.value)
  if (!hit) return
  emit('load', hit.spec); toast(`已载入预设「${hit.name}」（整体替换当前条件）`)
}
function save() {
  const name = presetName.value.trim()
  if (!name) return
  addRoot(); addPrune()
  if (name.length > 80) return toast('预设名最长 80 个字符', 'warn')
  emit('save-preset', name); presetName.value = ''
}
function run() {
  if (!props.spec.roots.length) { error.value = '请至少添加一个搜索目录'; return }
  if (props.spec.mode === 'content' && !props.spec.term.trim()) { error.value = '内容搜索需要填写关键词'; return }
  if (props.spec.mode === 'column' && !props.spec.columnName.trim()) { error.value = '列匹配需要填写列名'; return }
  if (props.spec.depth === 'custom' && (!Number.isInteger(props.spec.maxDepth) || props.spec.maxDepth < 1)) { error.value = '自定义递归深度必须为 1–64 的整数'; return }
  error.value = ''; emit('run')
}
function deleteSelected() {
  if (presetId.value === null) return
  emit('delete-preset', presetId.value); presetId.value = null
}
const summary = computed(() => [
  props.spec.roots.join('、') || '未设目录', { name: '文件名', content: '内容含', column: '列名' }[props.spec.mode],
  props.spec.depth === 'custom' ? `自定义 ${props.spec.maxDepth} 层` : '', props.spec.stopAfterListing ? '仅列候选' : '',
  props.spec.onePerFolder ? '每目录一个' : '', props.spec.workers !== 4 ? `并发 ${props.spec.workers}` : '',
  props.spec.timeout != null ? `超时 ${props.spec.timeout}s` : '', props.spec.maxEntries != null ? `条目 ${props.spec.maxEntries}` : '',
  props.spec.maxCandidates != null ? `候选 ${props.spec.maxCandidates}` : '', props.spec.maxMatches != null ? `命中 ${props.spec.maxMatches}` : '',
].filter(Boolean).join(' · '))
</script>

<template>
  <section class="sc">
    <div class="m-toolbar sc-head">
      <b>搜索条件</b>
      <span v-if="collapsed" class="sc-summary" :title="summary">{{ summary }}</span>
      <select v-model="presetId" class="m-select" aria-label="载入预设" @change="pickPreset"><option :value="null">载入预设</option><option v-for="p in presets" :key="p.id" :value="p.id">{{ p.name }}</option></select>
      <button class="m-btn danger" :disabled="presetId === null" aria-label="删除预设" @click="deleteSelected">删除</button>
      <input v-model="presetName" class="m-input" placeholder="预设名" maxlength="80" aria-label="预设名" @keyup.enter="save">
      <button class="m-btn" :disabled="!presetName.trim()" @click="save">存为预设</button>
      <button class="m-btn" @click="collapsed = !collapsed">{{ collapsed ? '展开条件' : '收起条件' }}</button>
      <button class="m-btn pri" :disabled="!canRun" @click="run">搜索</button>
    </div>

    <div v-show="!collapsed" class="sc-form">
      <p v-if="error" class="sc-error">{{ error }}</p>
      <div class="sc-block"><b>范围</b>
        <div class="m-toolbar"><span v-for="r in spec.roots" :key="r" class="chipx">{{ r }} <button class="sc-x" :aria-label="`移除 ${r}`" @click="patch({ roots: spec.roots.filter(x => x !== r) })">×</button></span><input v-model="rootDraft" class="m-input" placeholder="绝对路径，回车添加（最多 20 条）" @keyup.enter="addRoot" @blur="addRoot"><button class="m-btn" :disabled="!currentPath" @click="patch({ roots: [...new Set([...spec.roots, currentPath])] })">使用当前目录</button></div>
        <div class="m-toolbar"><span class="m-label">递归深度</span><select v-model="spec.depth" class="m-select" aria-label="递归深度"><option value="self">仅当前层</option><option value="children">含下一层</option><option value="all">全部递归</option><option value="custom">自定义</option></select><input v-if="spec.depth === 'custom'" v-model.number="spec.maxDepth" class="m-input" type="number" min="1" max="64" style="width:70px" aria-label="自定义递归层数"><span class="m-label">跳过目录</span><span v-for="p in spec.prunes" :key="p" class="chipx">{{ p }} <button class="sc-x" :aria-label="`移除跳过目录 ${p}`" @click="patch({ prunes: spec.prunes.filter(x => x !== p) })">×</button></span><input v-model="pruneDraft" class="m-input" placeholder="fnmatch，如 *backup*" @keyup.enter="addPrune" @blur="addPrune"></div>
      </div>

      <div class="sc-block"><b>过滤</b>
        <div class="m-toolbar"><input v-model="spec.namePattern" class="m-input" placeholder="名称模式 fnmatch，如 *RT*.csv" aria-label="名称模式"><span class="m-label">修改时间</span><input v-model="spec.timeFrom" type="datetime-local" class="m-input" aria-label="修改时间起"><span>至</span><input v-model="spec.timeTo" type="datetime-local" class="m-input" aria-label="修改时间止"><label class="m-label"><input v-model="spec.dataOnly" type="checkbox"> 仅数据文件</label></div>
        <p class="sc-note">仅数据文件 = 非隐藏 CSV 且排除 Sum_*.csv；关闭后可搜日志，但隐藏条目始终排除。</p>
      </div>

      <div class="sc-block"><b>命中</b>
        <div class="m-toolbar"><span class="m-label">匹配模式</span><select v-model="spec.mode" class="m-select" aria-label="匹配模式"><option value="name">文件名</option><option value="content">内容含</option><option value="column">列名</option></select>
          <input v-if="spec.mode === 'content'" v-model="spec.term" class="m-input" maxlength="200" placeholder="关键词" aria-label="内容关键词">
          <input v-if="spec.mode === 'column'" v-model="spec.columnName" class="m-input" maxlength="200" placeholder="精确列名，或 *BV*2* 通配" aria-label="列名">
          <select v-if="spec.mode === 'content'" v-model="spec.matching" class="m-select" aria-label="匹配方式"><option value="sub">子串</option><option value="word">整词</option><option value="fuzzy">模糊</option></select>
          <label v-if="spec.mode === 'content'" class="m-label"><input v-model="spec.caseSensitive" type="checkbox"> 区分大小写</label>
          <label class="m-label"><input v-model="spec.onePerFolder" type="checkbox"> 每目录只取一个</label>
        </div>
        <p v-if="spec.mode === 'name'" class="sc-note">文件名档使用上方「名称模式」的大小写敏感 fnmatch，不需要关键词。</p>
        <p v-if="spec.mode === 'column'" class="sc-note">列名 fnmatch 大小写敏感；一个文件可命中多列，取值行数在高级区设置，有列无值显示 no data。</p>
      </div>

      <details class="sc-adv" :open="advanced" @toggle="advanced = ($event.target as HTMLDetailsElement).open"><summary>高级：并发、超时与各上限（留空即用后端默认值）</summary>
        <div class="sc-grid">
          <label>并发<input v-model.number="spec.workers" class="m-input" type="number" min="1" max="8"></label>
          <label>超时(秒)<input v-model.number="spec.timeout" class="m-input" type="number" min="30" max="3600" placeholder="600"></label>
          <label>条目上限<input v-model.number="spec.maxEntries" class="m-input" type="number" min="1" placeholder="200000"></label>
          <label>候选上限<input v-model.number="spec.maxCandidates" class="m-input" type="number" min="1" placeholder="5000"></label>
          <label>命中上限<input v-model.number="spec.maxMatches" class="m-input" type="number" min="1" placeholder="2000"></label>
          <label v-if="spec.mode === 'content'"><input v-model="spec.allowGrep" type="checkbox"> 允许服务端 grep</label>
          <label><input v-model="spec.stopAfterListing" type="checkbox"> 仅列候选</label>
          <template v-if="spec.mode === 'content'"><label><input v-model="spec.firstHit" type="checkbox"> 每文件只取第一条</label><label>每文件命中<input v-model.number="spec.matchesPerFile" class="m-input" type="number" min="1" max="20" :disabled="spec.firstHit" placeholder="1"></label></template>
          <label v-if="spec.mode === 'column'">取值行数<input v-model.number="spec.columnRows" class="m-input" type="number" min="1" max="50"></label>
        </div>
      </details>
    </div>
  </section>
</template>

<style scoped>
.sc { border:1px solid var(--vp-c-border); border-radius:9px; background:var(--vp-c-bg-soft); }
.sc-head { margin:0; padding:8px 10px; border-bottom:1px solid var(--vp-c-border); }
.sc-summary { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--vp-c-text-2); font-size:12px; }
.sc-form { padding:4px 12px 12px; }
.sc-block { padding:9px 0; border-bottom:1px dashed var(--vp-c-border); }
.sc-block > b { color:var(--vp-c-brand-1); font-size:12px; }
.sc-note,.sc-error { font-size:12px; color:var(--vp-c-text-2); margin:6px 0 0; }
.sc-error { color:var(--intro-err); }
.sc-adv { margin-top:10px; }
.sc-adv summary { cursor:pointer; color:var(--vp-c-text-2); font-size:12px; font-weight:700; }
.sc-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(170px,1fr)); gap:8px 12px; padding-top:10px; }
.sc-grid label { display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size:12px; color:var(--vp-c-text-2); }
.sc-x { border:0; background:none; color:var(--intro-err); cursor:pointer; }
</style>
