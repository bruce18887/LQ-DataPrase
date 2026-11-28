<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Match, MockRun, ResultRow } from './sftpSearchMockData'
import { csvFor, resultRows } from './sftpSearchMockData'
import { download, toast } from '../useUi'

const props = defineProps<{ run: MockRun; actionsDisabled: boolean }>()
const emit = defineEmits<{ download: [string[]]; parse: [string[]] }>()
const rows = computed(() => resultRows(props.run))
const showingCandidates = computed(() => props.run.spec.mode === 'name' || props.run.spec.stopAfterListing || !props.run.matches.length)
const grouped = ref(false)
const collapsed = ref(new Set<string>())
const selected = ref(new Set<string>())
const sortKey = ref('')
const sortAsc = ref(true)
const dir = (path: string) => path.split('/').slice(0, -1).join('/') || '/'
const groups = computed(() => {
  const map = new Map<string, ResultRow[]>()
  rows.value.forEach(r => { const d = dir(r.path); map.set(d, [...(map.get(d) || []), r]) })
  return [...map.entries()]
})
function sortValue(row: ResultRow, key: string): unknown {
  if (key === 'column_name') return columns(row as Match).map(c => c.column_name).join(' | ')
  if (key === 'values') return columns(row as Match).map(c => `${c.column_name}=${c.values.join(' | ')}`).join('; ')
  return (row as unknown as Record<string, unknown>)[key] ?? ''
}
const sorted = computed(() => {
  if (!sortKey.value) return rows.value
  return [...rows.value].sort((a, b) => {
    const av = sortValue(a, sortKey.value)
    const bv = sortValue(b, sortKey.value)
    const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv))
    return cmp * (sortAsc.value ? 1 : -1)
  })
})
watch(() => props.run.id, () => { selected.value.clear(); collapsed.value.clear(); sortKey.value = '' })
function sort(key: string) { if (sortKey.value === key) sortAsc.value = !sortAsc.value; else { sortKey.value = key; sortAsc.value = true } }
function toggleGroup() { grouped.value = !grouped.value; collapsed.value.clear(); sortKey.value = '' }
function toggleDir(path: string) { const next = new Set(collapsed.value); next.has(path) ? next.delete(path) : next.add(path); collapsed.value = next }
function toggle(path: string) { const next = new Set(selected.value); next.has(path) ? next.delete(path) : next.add(path); selected.value = next }
function all() { selected.value = selected.value.size ? new Set() : new Set(rows.value.map(r => r.path)) }
function exportCsv() {
  if (!rows.value.length) return
  download(`sftp_search_${props.run.spec.mode}_demo.csv`, csvFor(rows.value, props.run.spec.mode), 'text/csv;charset=utf-8')
  toast(`已导出 ${rows.value.length} 行 CSV`)
}
function action(parse: boolean) { emit(parse ? 'parse' : 'download', [...selected.value]) }
const modeLabel = computed(() => ({ name: '文件名', content: '内容', column: '列值' }[props.run.spec.mode]))
const time = (n: number) => { const d = new Date(n * 1000); const p = (x: number) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` }
const size = (n: number) => n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`
function columns(row: Match) { return row.columns ?? [] }
function snippetParts(text: string) {
  const term = props.run.spec.term
  if (!term) return [{ text, hit: false }]
  const hay = props.run.spec.caseSensitive ? text : text.toLowerCase()
  const needle = props.run.spec.caseSensitive ? term : term.toLowerCase()
  const i = hay.indexOf(needle)
  return i < 0 ? [{ text, hit: false }] : [{ text: text.slice(0, i), hit: false }, { text: text.slice(i, i + term.length), hit: true }, { text: text.slice(i + term.length), hit: false }]
}
const valueText = (row: Match, name: string) => {
  const cols = columns(row).filter(c => c.column_name === name)
  return cols.map(c => c.values.length ? c.values.slice(0, 5).join(' | ') + (c.values.length > 5 ? ` +${c.values.length - 5}` : '') : 'no data').join('; ')
}
function valuesText(row: Match) {
  const cols = columns(row)
  return cols.map(c => `${cols.length > 1 ? c.column_name + '=' : ''}${valueText(row, c.column_name)}`).join('; ')
}
</script>

<template>
  <section class="sr">
    <div class="m-toolbar sr-bar">
      <b>{{ modeLabel }}结果</b><span>候选 {{ run.candidateCount }} · 命中 {{ run.matchCount }} · 表格 {{ rows.length }} 行</span>
      <span v-if="showingCandidates && run.spec.mode !== 'name'" class="warn">待扫描候选</span>
      <span class="grow"></span>
      <button class="m-btn" @click="toggleGroup">{{ grouped ? '切成扁平' : '按目录分组' }}</button>
      <template v-if="grouped"><button class="m-btn" @click="collapsed = new Set()">全部展开</button><button class="m-btn" @click="collapsed = new Set(groups.map(g => g[0]))">全部折叠</button></template>
      <button class="m-btn" :disabled="!rows.length" @click="all">{{ selected.size ? `取消勾选 (${selected.size})` : '全选' }}</button>
      <button class="m-btn" :disabled="!rows.length" @click="exportCsv">导出 CSV</button>
      <button class="m-btn" :disabled="!selected.size || actionsDisabled" @click="action(false)">下载</button>
      <button class="m-btn pri" :disabled="!selected.size || actionsDisabled" @click="action(true)">下载并解析</button>
    </div>
    <p v-if="actionsDisabled" class="sr-note">搜索进行中、取消冷却或已有传输时，下载按钮禁用；CSV 导出仍可用。</p>
    <div class="m-table-wrap sr-wrap">
      <table class="m-table sr-table">
        <thead><tr>
          <th><input type="checkbox" :checked="selected.size === rows.length && rows.length > 0" @change="all" aria-label="全选结果"></th>
          <th><button class="sr-sort" :disabled="grouped" @click="sort('name')">名称 {{ sortKey === 'name' ? (sortAsc ? '↑' : '↓') : '' }}</button></th>
          <template v-if="run.spec.mode !== 'column'"><th><button class="sr-sort" :disabled="grouped" @click="sort('size')">大小 {{ sortKey === 'size' ? (sortAsc ? '↑' : '↓') : '' }}</button></th><th><button class="sr-sort" :disabled="grouped" @click="sort('mtime')">修改时间 {{ sortKey === 'mtime' ? (sortAsc ? '↑' : '↓') : '' }}</button></th></template>
          <template v-if="run.spec.mode === 'content'"><th><button class="sr-sort" :disabled="grouped" @click="sort('line')">命中行 {{ sortKey === 'line' ? (sortAsc ? '↑' : '↓') : '' }}</button></th><th><button class="sr-sort" :disabled="grouped" @click="sort('snippet')">命中片段 {{ sortKey === 'snippet' ? (sortAsc ? '↑' : '↓') : '' }}</button></th></template>
          <template v-if="run.spec.mode === 'column'"><th><button class="sr-sort" :disabled="grouped" @click="sort('column_name')">列名 {{ sortKey === 'column_name' ? (sortAsc ? '↑' : '↓') : '' }}</button></th><th><button class="sr-sort" :disabled="grouped" @click="sort('values')">值 {{ sortKey === 'values' ? (sortAsc ? '↑' : '↓') : '' }}</button></th></template>
          <template v-if="run.spec.mode !== 'name'"><th><button class="sr-sort" :disabled="grouped" @click="sort('test_file')">TestFile {{ sortKey === 'test_file' ? (sortAsc ? '↑' : '↓') : '' }}</button></th><th><button class="sr-sort" :disabled="grouped" @click="sort('start_time')">StartTime {{ sortKey === 'start_time' ? (sortAsc ? '↑' : '↓') : '' }}</button></th><th v-if="run.spec.mode === 'content'"><button class="sr-sort" :disabled="grouped" @click="sort('pts_modify_time')">PtsModifyTime {{ sortKey === 'pts_modify_time' ? (sortAsc ? '↑' : '↓') : '' }}</button></th></template>
          <th><button class="sr-sort" :disabled="grouped" @click="sort('path')">路径 {{ sortKey === 'path' ? (sortAsc ? '↑' : '↓') : '' }}</button></th>
        </tr></thead>
        <tbody>
          <template v-if="grouped">
            <template v-for="[directory, items] in groups" :key="directory">
              <tr class="sr-group"><td></td><td colspan="20"><button @click="toggleDir(directory)">{{ collapsed.has(directory) ? '▶' : '▼' }} {{ directory }} · {{ items.length }} 个{{ showingCandidates ? '候选' : '命中' }}</button></td></tr>
              <tr v-for="r in collapsed.has(directory) ? [] : items" :key="r.path">
                <td><input type="checkbox" :checked="selected.has(r.path)" @change="toggle(r.path)" :aria-label="`选择 ${r.path}`"></td><td>{{ r.name }}</td>
                <template v-if="run.spec.mode !== 'column'"><td>{{ size(r.size) }}</td><td>{{ time(r.mtime) }}</td></template>
                <template v-if="run.spec.mode === 'content'"><td>{{ (r as Match).line }}</td><td class="sr-snippet"><span v-for="(p, i) in snippetParts((r as Match).snippet || '')" :key="i" :class="{ mark: p.hit }">{{ p.text }}</span></td></template>
                <template v-if="run.spec.mode === 'column'"><td>{{ columns(r as Match).map(c => c.column_name).join(' | ') }}</td><td>{{ valuesText(r as Match) }}</td></template>
                <template v-if="run.spec.mode !== 'name'"><td>{{ (r as Match).test_file }}</td><td>{{ (r as Match).start_time }}</td><td v-if="run.spec.mode === 'content'">{{ (r as Match).pts_modify_time }}</td></template>
                <td :title="r.path">{{ r.path }}</td>
              </tr>
            </template>
          </template>
          <tr v-for="r in grouped ? [] : sorted" :key="r.path">
            <td><input type="checkbox" :checked="selected.has(r.path)" @change="toggle(r.path)" :aria-label="`选择 ${r.path}`"></td><td>{{ r.name }}</td>
            <template v-if="run.spec.mode !== 'column'"><td>{{ size(r.size) }}</td><td>{{ time(r.mtime) }}</td></template>
            <template v-if="run.spec.mode === 'content'"><td>{{ (r as Match).line }}</td><td class="sr-snippet"><span v-for="(p, i) in snippetParts((r as Match).snippet || '')" :key="i" :class="{ mark: p.hit }">{{ p.text }}</span></td></template>
            <template v-if="run.spec.mode === 'column'"><td>{{ columns(r as Match).map(c => c.column_name).join(' | ') }}</td><td>{{ valuesText(r as Match) }}</td></template>
            <template v-if="run.spec.mode !== 'name'"><td>{{ (r as Match).test_file }}</td><td>{{ (r as Match).start_time }}</td><td v-if="run.spec.mode === 'content'">{{ (r as Match).pts_modify_time }}</td></template>
            <td :title="r.path">{{ r.path }}</td>
          </tr>
          <tr v-if="!rows.length"><td colspan="20" class="sr-note">还没有结果——换匹配模式、扩大递归深度或关掉「仅数据文件」试试。</td></tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.sr { border:1px solid var(--vp-c-border); border-radius:8px; overflow:hidden; }
.sr-bar { margin:0; padding:8px; background:var(--vp-c-bg-soft); }
.sr-wrap { max-height:390px; overflow:auto; border-top:1px solid var(--vp-c-border); }
.sr-table th,.sr-table td { white-space:nowrap; }
.sr-table td:nth-last-child(-n+2) { max-width:320px; overflow:hidden; text-overflow:ellipsis; }
.sr-sort { border:0; background:none; color:inherit; font:inherit; cursor:pointer; }
.sr-sort:disabled { cursor:default; opacity:.55; }
.sr-group { background:var(--vp-c-bg-soft); }
.sr-group button { border:0; background:none; color:var(--vp-c-text-1); font:inherit; font-weight:700; cursor:pointer; }
.sr-note { color:var(--vp-c-text-2); font-size:12px; margin:6px; }
.sr-snippet { font-family:Consolas,monospace; max-width:380px; }
.mark { background:color-mix(in srgb,var(--vp-c-brand-1) 28%,transparent); color:var(--vp-c-text-1); font-weight:700; }
.warn { color:var(--intro-warn); font-size:12px; }
</style>
