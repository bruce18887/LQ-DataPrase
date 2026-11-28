<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { toast, dialog } from '../useUi'

type Row = { name: string; dir: boolean; size: number; mtime: string }
type Config = { name: string; host: string; port: number; username: string; hasPassword: boolean }
type Transfer = { kind: 'file' | 'dir' | 'batch'; label: string; percent: number; current: number; total: number; done: number; bytes: number; onDone?: () => void }

const connected = ref(true)
const path = ref('/home/datalogs/2026Q4/LOTC')
const query = ref('')
const fileType = ref<'csv' | 'all'>('csv')
const sortBy = ref<'name' | 'size' | 'mtime'>('mtime')
const sortOrder = ref<'asc' | 'desc'>('desc')
const loaded = ref(500)
const loadingMore = ref(false)
const selected = ref(new Set<string>())
const parsed = ref<string[]>([])
const transfer = ref<Transfer | null>(null)
const cooldown = ref(false)
const searchActive = ref(false)
const ctx = ref<{ x: number; y: number; path: string } | null>(null)
const conn = ref({ host: 'demo.sftp.local', port: 22, username: 'demo', password: '' })
const configs = ref<Config[]>([{ name: '演示服务器', host: 'demo.sftp.local', port: 22, username: 'demo', hasPassword: true }])
const activeConfig = ref<Config | null>(null)
const saveOpen = ref(false)
const pendingPath = ref('')
const configName = ref('')
const formError = ref('')
let timer: ReturnType<typeof setInterval> | null = null
let moreTimer: ReturnType<typeof setTimeout> | null = null
let cooldownTimer: ReturnType<typeof setTimeout> | null = null

const PAGE_SIZE = 500
const parts = computed(() => path.value.split('/').filter(Boolean))
const csv = (name: string) => name.toLowerCase().endsWith('.csv')
const allRows = computed<Row[]>(() => {
  const dirs = ['LOTA', 'LOTB', 'archive'].map(name => ({ name, dir: true, size: 0, mtime: '2026-11-20 09:10' }))
  const special = ['FT_RT1_A.csv', 'Sum_FT_RT1.csv', 'tester_01.log', 'FT_RT2_A.csv', 'FT_RT2_B.csv', 'notes.txt']
  const files = Array.from({ length: 501 }, (_, i): Row => {
    const name = special[i] ?? `RT_${String(i + 1).padStart(3, '0')}_${i % 2 ? 'FT' : 'BP'}.csv`
    return { name, dir: false, size: 2048 + i * 7919, mtime: `2026-11-${String(1 + i % 28).padStart(2, '0')} ${String(8 + i % 10).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}` }
  })
  return [...dirs, ...files]
})
const serverSorted = computed(() => [...allRows.value].sort((a, b) => {
  const av = sortBy.value === 'name' ? a.name : sortBy.value === 'size' ? a.size : a.mtime
  const bv = sortBy.value === 'name' ? b.name : sortBy.value === 'size' ? b.size : b.mtime
  const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv))
  return cmp * (sortOrder.value === 'asc' ? 1 : -1)
}))
const pageRows = computed(() => serverSorted.value.slice(0, loaded.value))
const typeRows = computed(() => pageRows.value.filter(r => r.dir || fileType.value === 'all' || csv(r.name)))
const filtered = computed(() => {
  const q = query.value.toLowerCase()
  return typeRows.value.filter(r => !q || r.name.toLowerCase().includes(q))
})
const selectable = computed(() => pageRows.value.filter(r => !r.dir && csv(r.name)))
const allSelected = computed(() => selectable.value.length > 0 && selectable.value.every(r => selected.value.has(path.value + '/' + r.name)))
const someSelected = computed(() => selectable.value.some(r => selected.value.has(path.value + '/' + r.name)) && !allSelected.value)
const dirCount = computed(() => typeRows.value.filter(r => r.dir).length)
const fileCount = computed(() => typeRows.value.filter(r => !r.dir).length)
const totalSize = computed(() => typeRows.value.reduce((n, r) => n + r.size, 0))
const busy = computed(() => !!transfer.value || cooldown.value || searchActive.value)
const hasMore = computed(() => loaded.value < allRows.value.length)
const sizeText = (n: number) => n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`

function join(name: string) { return (path.value === '/' ? '' : path.value.replace(/\/+$/, '')) + '/' + name }
function navigate(next: string) {
  if (transfer.value) return toast('已有传输在进行，结束后再换目录', 'warn')
  path.value = next; loaded.value = PAGE_SIZE; selected.value.clear(); query.value = ''
}
function parent() { const p = [...parts.value]; p.pop(); navigate('/' + p.join('/')) }
function sort(prop: typeof sortBy.value) {
  if (sortBy.value === prop) sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc'
  else { sortBy.value = prop; sortOrder.value = 'asc' }
  loaded.value = PAGE_SIZE
}
function more() {
  if (loadingMore.value || !hasMore.value) return
  loadingMore.value = true
  moreTimer = setTimeout(() => { loaded.value = Math.min(allRows.value.length, loaded.value + PAGE_SIZE); loadingMore.value = false; moreTimer = null }, 350)
}
function toggleAll(value: boolean) { selectable.value.forEach(r => value ? selected.value.add(join(r.name)) : selected.value.delete(join(r.name))) }
function invert() { selectable.value.forEach(r => { const p = join(r.name); selected.value.has(p) ? selected.value.delete(p) : selected.value.add(p) }) }
function onContext(row: Row, e: MouseEvent) {
  if (!row.dir) { ctx.value = null; return }
  e.preventDefault(); ctx.value = { x: e.clientX, y: e.clientY, path: join(row.name) }
}
function searchHere(p?: string) {
  const root = p ?? path.value
  ctx.value = null
  window.dispatchEvent(new CustomEvent('intro:sftp-root', { detail: root }))
  document.getElementById('sftp-search')?.scrollIntoView({ behavior: 'smooth' })
}
function closeCtx(e: MouseEvent) { if (!(e.target as HTMLElement).closest('.sb-ctx')) ctx.value = null }
function onSearchState(e: Event) { searchActive.value = !!(e as CustomEvent).detail }

function start(kind: Transfer['kind'], label: string, total = 1, onDone?: () => void) {
  if (busy.value) return toast(busy.value && searchActive.value ? '搜索进行中：下载与搜索互斥' : '已有传输在进行，请稍候', 'warn')
  if (timer) clearInterval(timer)
  transfer.value = { kind, label, percent: 0, current: 0, total, done: 0, bytes: total * 512 * 1024, onDone }
  timer = setInterval(() => {
    const t = transfer.value
    if (!t) return
    t.percent = Math.min(100, t.percent + 10)
    t.current = Math.min(t.total, Math.floor(t.total * t.percent / 100))
    t.done = t.current * 512 * 1024
    if (t.percent < 100) return
    clearInterval(timer!); timer = null
    if (t.kind === 'file') toast(`已导入 ${t.label.replace(/^(下载|解析) /, '')}（单文件注册，演示）`)
    else if (t.kind === 'dir') toast(`目录已注册为 batch（${t.total} 个 CSV，演示）`)
    else if (t.label.includes('解析')) toast(`已成功导入 ${t.total}/${t.total} 个文件（批次: DEMO_FT_20261128）`)
    else toast(`已按 single 注册 ${t.total} 个文件（批量下载，演示）`)
    if (t.kind !== 'file') notifyFiles(t.label, t.total)
    t.onDone?.()
    transfer.value = null
  }, 220)
}
function notifyFiles(label: string, total: number) {
  const names = label.includes('解析') || transfer.value?.kind === 'batch'
    ? Array.from({ length: Math.min(total, 3) }, (_, i) => `DEMO_${i + 1}.csv`) : []
  names.forEach(n => { if (!parsed.value.includes(n)) parsed.value.push(n) })
}
function single(row: Row, parse: boolean) {
  start('file', `${parse ? '解析' : '下载'} ${row.name}`, 1, () => {
    if (!parsed.value.includes(row.name)) parsed.value.push(row.name)
  })
}
function directory(row: Row) { start('dir', row.name, 24) }
function batch(parse: boolean) {
  const count = [...selected.value].length
  if (!count) return
  start('batch', parse ? '批量下载解析' : '批量下载', count)
}
function cancel() {
  transfer.value = null
  if (timer) clearInterval(timer)
  timer = null; cooldown.value = true
  cooldownTimer = setTimeout(() => { cooldown.value = false }, 1200)
  toast('已取消传输；1.2 秒后可重试')
}
function disconnect() {
  if (transfer.value) return toast('请先取消或等待当前传输结束', 'warn')
  connected.value = false; activeConfig.value = null; selected.value.clear(); pendingPath.value = path.value
  toast('已断开；重新进入页面不会自动重连（演示）')
}
function openSave() {
  if (!conn.value.host || !conn.value.username) return
  configName.value = activeConfig.value?.name || conn.value.host; formError.value = ''; saveOpen.value = true
}
function save() {
  const name = configName.value.trim()
  if (!name) { formError.value = '配置名称不能为空'; return }
  if (name.length > 50) { formError.value = '配置名称最长 50 个字符'; return }
  const old = configs.value.find(c => c.name === name)
  const item = { name, host: conn.value.host, port: conn.value.port, username: conn.value.username, hasPassword: !!conn.value.password || !!old?.hasPassword }
  if (old) Object.assign(old, item); else configs.value.push(item)
  activeConfig.value = item; conn.value.password = ''; saveOpen.value = false
  toast('配置已保存；密码由服务端加密保存且不回传')
}
function load(c: Config) {
  activeConfig.value = c
  conn.value = { host: c.host, port: c.port, username: c.username, password: '' }
  toast(`已加载「${c.name}」；密码留空将使用服务端已存密码`)
}
function remove(c: Config) {
  const name = c.name.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))
  dialog('删除配置', `确定删除配置「${name}」？`, [
    { label: '取消' },
    { label: '删除', cls: 'danger', fn: () => { configs.value = configs.value.filter(x => x !== c); if (activeConfig.value === c) activeConfig.value = null; toast('配置已删除') } },
  ])
}
function connect() {
  if (!conn.value.host || !conn.value.username) { formError.value = '请输入主机地址和用户名'; return }
  formError.value = ''; connected.value = true; navigate(pendingPath.value || '/home/datalogs/2026Q4/LOTC'); pendingPath.value = ''
  toast(activeConfig.value && !conn.value.password ? '已连接（使用服务端已存密码）' : '已连接（演示）')
}

onMounted(() => { document.addEventListener('click', closeCtx); window.addEventListener('intro:sftp-search-state', onSearchState) })
onBeforeUnmount(() => {
  document.removeEventListener('click', closeCtx); window.removeEventListener('intro:sftp-search-state', onSearchState)
  if (timer) clearInterval(timer); if (moreTimer) clearTimeout(moreTimer); if (cooldownTimer) clearTimeout(cooldownTimer)
})
</script>

<template>
  <MockFrame title="SFTP 浏览器 · 已发布版本" id="sftp-browser">
    <div class="sb-top">
      <span class="tag" :class="connected ? 'ok' : 'mut'">{{ connected ? '已连接' : '未连接' }}</span>
      <span class="sb-note">合成目录 · 每页 500 条 · 服务端排序</span>
    </div>

    <template v-if="!connected">
      <div class="sb-connect">
        <label>主机<input v-model="conn.host" class="m-input" aria-label="主机"></label>
        <label>端口<input v-model.number="conn.port" class="m-input" type="number" min="1" max="65535" aria-label="端口"></label>
        <label>用户名<input v-model="conn.username" class="m-input" aria-label="用户名"></label>
        <label>密码<input v-model="conn.password" class="m-input" type="password" :placeholder="activeConfig?.hasPassword ? '已保存，留空则用已存密码' : '密码'" aria-label="密码"></label>
        <button class="m-btn pri" @click="connect">连接</button>
        <button class="m-btn" @click="openSave">保存配置</button>
      </div>
      <p v-if="formError" class="sb-error">{{ formError }}</p>
      <p v-if="pendingPath" class="sb-note">上次访问路径：{{ pendingPath }}，连接后将自动跳转。</p>
      <p class="sb-note">保存密码的配置可自动重连并恢复路径；主动断开后不自动重连。密码不会回传浏览器。</p>
      <div v-if="configs.length" class="sb-configs">
        <b>已保存配置</b>
        <div v-for="c in configs" :key="c.name" class="sb-config">
          <span><b>{{ c.name }}</b> · {{ c.host }}:{{ c.port }} · {{ c.username }}</span>
          <span v-if="c.hasPassword" class="tag ok">已保存密码</span>
          <button class="m-btn" @click="load(c)">加载</button>
          <button class="m-btn danger" :aria-label="`删除配置 ${c.name}`" @click="remove(c)">删除</button>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="m-toolbar sb-nav">
        <button class="m-btn" :disabled="!!transfer" @click="parent">上一级</button>
        <button class="chipx" @click="navigate('/')">/</button>
        <template v-for="(p, i) in parts" :key="p + i"><span>/</span><button class="chipx" @click="navigate('/' + parts.slice(0, i + 1).join('/'))">{{ p }}</button></template>
      </div>
      <div class="m-toolbar">
        <select v-model="fileType" class="m-select" aria-label="文件类型过滤"><option value="csv">仅 CSV</option><option value="all">全部文件</option></select>
        <input v-model="query" class="m-input" placeholder="搜索文件..." aria-label="搜索文件">
        <button class="m-btn" @click="searchHere()">高级搜索</button>
        <span class="grow"></span><button class="m-btn danger" @click="disconnect">断开</button>
      </div>
      <div class="m-toolbar sb-batch">
        <label><input type="checkbox" :checked="allSelected" :indeterminate="someSelected" @change="toggleAll(($event.target as HTMLInputElement).checked)"> 全选</label>
        <button class="m-btn" @click="invert">反选</button>
        <span v-if="selected.size" class="tag">已选 {{ selected.size }} 个文件</span>
        <button class="m-btn pri" :disabled="!selected.size || busy" @click="batch(false)">批量下载</button>
        <button class="m-btn pri" :disabled="!selected.size || busy" @click="batch(true)">批量下载解析</button>
      </div>

      <div v-if="transfer && transfer.kind !== 'batch'" class="sb-progress" role="status">
        <div class="m-toolbar"><b>{{ transfer.kind === 'dir' ? '正在下载目录' : '正在下载' }} {{ transfer.label }}</b><span class="grow"></span><button class="m-btn danger" @click="cancel">取消</button></div>
        <div class="sb-track"><i :style="{ width: transfer.percent + '%' }"></i></div>
        <div class="sb-note">{{ transfer.percent }}% · {{ transfer.kind === 'dir' ? `${transfer.current}/${transfer.total} 文件 · ` : '' }}{{ sizeText(transfer.done) }} / {{ sizeText(transfer.bytes) }} · 1.2 MB/s · 预计剩余 {{ Math.max(0, 8 - transfer.current) }}s</div>
      </div>
      <div v-else-if="transfer" class="sb-progress" role="status"><b>{{ transfer.label }}进行中…</b><span class="sb-note">批量操作只有加载态，不提供 SSE 进度条或取消。</span></div>
      <p v-else-if="cooldown || searchActive" class="sb-note">{{ searchActive ? '搜索进行中：下载与搜索互斥' : '上一次取消仍在收尾（1.2 秒冷却）' }}</p>

      <div class="m-table-wrap">
        <table class="m-table sb-table">
          <thead><tr>
            <th><input type="checkbox" :checked="allSelected" :indeterminate="someSelected" @change="toggleAll(($event.target as HTMLInputElement).checked)" aria-label="全选 CSV"></th>
            <th><button class="sb-sort" @click="sort('name')">名称 {{ sortBy === 'name' ? (sortOrder === 'asc' ? '↑' : '↓') : '' }}</button></th>
            <th><button class="sb-sort" @click="sort('size')">大小 {{ sortBy === 'size' ? (sortOrder === 'asc' ? '↑' : '↓') : '' }}</button></th>
            <th><button class="sb-sort" @click="sort('mtime')">修改时间 {{ sortBy === 'mtime' ? (sortOrder === 'asc' ? '↑' : '↓') : '' }}</button></th>
            <th>操作</th>
          </tr></thead>
          <tbody>
            <tr v-for="r in filtered.slice(0, 12)" :key="r.name" @contextmenu="onContext(r, $event)">
              <td><input v-if="!r.dir && csv(r.name)" v-model="selected" type="checkbox" :value="join(r.name)" :aria-label="`选择 ${r.name}`"></td>
              <td><button class="sb-name" :class="{ dir: r.dir }" @click="r.dir ? navigate(join(r.name)) : undefined">{{ r.dir ? '[目录]' : '[文件]' }} {{ r.name }}</button></td>
              <td class="num">{{ r.dir ? '文件夹' : sizeText(r.size) }}</td><td>{{ r.mtime }}</td>
              <td>
                <template v-if="r.dir"><button class="m-btn" :disabled="busy" @click="directory(r)">下载</button><button class="m-btn" @click="navigate(join(r.name))">打开</button></template>
                <template v-else-if="csv(r.name)"><button class="m-btn" :disabled="busy" @click="single(r, false)">下载</button><button class="m-btn pri" :disabled="busy" @click="single(r, true)">解析</button></template>
                <span v-else class="tag mut">仅支持 CSV</span>
              </td>
            </tr>
            <tr v-if="!filtered.length"><td colspan="5" class="sb-note">暂无文件（目录为空或当前过滤无匹配）</td></tr>
          </tbody>
        </table>
      </div>
      <div class="m-foot sb-stats"><span>{{ dirCount }} 个文件夹 / {{ fileCount }} 个文件 / 总计 {{ sizeText(totalSize) }} / 当前类型 {{ typeRows.length }} 项</span><span v-if="hasMore">已加载 {{ loaded }} / {{ allRows.length }} 项</span><button class="m-btn" :disabled="loadingMore || !!transfer" @click="more">{{ loadingMore ? '加载中…' : '加载更多' }}</button></div>
      <p class="sb-note">复刻表格只展示前 12 行；计数、分页与选择仍按完整页计算。目录下载默认只收非隐藏、非 Sum 的 CSV。</p>
      <div v-if="parsed.length" class="chips"><span class="m-label">已注册入库：</span><span v-for="p in parsed" :key="p" class="tag ok">{{ p }}</span></div>
    </template>

    <div v-if="ctx" class="sb-ctx" :style="{ left: ctx.x + 'px', top: ctx.y + 'px' }" role="menu"><button @click="searchHere(ctx.path)">在此目录搜索</button></div>
    <div v-if="saveOpen" class="sb-dialog" role="dialog" aria-modal="true" aria-label="保存配置">
      <b>保存配置</b><label>配置名称<input v-model="configName" class="m-input" maxlength="50" @input="formError = ''"></label>
      <p v-if="formError" class="sb-error">{{ formError }}</p>
      <div class="m-toolbar"><button class="m-btn" @click="saveOpen = false">取消</button><button class="m-btn pri" @click="save">保存</button></div>
    </div>
  </MockFrame>
</template>

<style scoped>
.sb-top,.sb-stats { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.sb-note { color:var(--vp-c-text-2); font-size:12px; margin:6px 0; }
.sb-nav { align-items:center; }
.sb-batch { border-top:1px dashed var(--vp-c-border); padding-top:8px; }
.sb-connect,.sb-configs { display:grid; gap:9px; margin:10px 0; }
.sb-connect { grid-template-columns:repeat(4,minmax(110px,1fr)); }
.sb-connect label,.sb-dialog label { display:grid; gap:4px; font-size:12px; color:var(--vp-c-text-2); }
.sb-config { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:8px; border:1px solid var(--vp-c-border); border-radius:8px; }
.sb-error { color:var(--intro-err); font-size:12px; }
.sb-table th,.sb-table td { white-space:nowrap; }
.sb-sort { border:0; background:none; color:inherit; font:inherit; cursor:pointer; }
.sb-name { border:0; background:none; color:var(--vp-c-text-1); cursor:default; font:inherit; }
.sb-name.dir { color:var(--intro-warn); cursor:pointer; font-weight:700; }
.sb-track { height:9px; background:var(--vp-c-bg-soft); border-radius:9px; overflow:hidden; }
.sb-track i { display:block; height:100%; background:var(--vp-c-brand-1); transition:width .2s; }
.sb-ctx { position:fixed; z-index:3000; padding:6px; background:var(--vp-c-bg); border:1px solid var(--vp-c-border); border-radius:7px; box-shadow:var(--vp-shadow-2); }
.sb-ctx button { border:0; background:none; color:var(--vp-c-text-1); padding:7px 12px; cursor:pointer; }
.sb-dialog { position:fixed; z-index:3001; left:50%; top:50%; transform:translate(-50%,-50%); width:min(380px,90vw); display:grid; gap:12px; padding:20px; background:var(--vp-c-bg); border:1px solid var(--vp-c-border); border-radius:12px; box-shadow:var(--vp-shadow-3); }
@media (max-width:700px) { .sb-connect { grid-template-columns:1fr 1fr; } }
</style>
