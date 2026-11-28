<script setup lang="ts">
import { ref, computed } from 'vue'
import MockFrame from './MockFrame.vue'
import UsersMock from './UsersMock.vue'
import { AU_EVENTS, AU_SEED } from '../data'
import { toast } from '../useUi'

interface AuditRow { id: number; t: string; ev: string; op: string; tg: string; ip: string; d: string }
const extra = ref<AuditRow[]>([])
const now = new Date()
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const seedOrigin = new Date(2026, 10, 12)
const dayShift = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - seedOrigin.getTime()) / 86400000)
const seed = computed<AuditRow[]>(() => AU_SEED.map((r, i) => {
  const shifted = new Date(`${r.t.slice(0, 10)}T00:00:00`)
  shifted.setDate(shifted.getDate() + dayShift)
  return { ...r, id: i + 1, t: `${day(shifted)}${r.t.slice(10)}` }
}))
let nextId = 100
function onAudit(ev: string, op: string, tg: string, d: string) {
  extra.value.unshift({ id: nextId++, t: `${day(now)} ${new Date().toTimeString().slice(0, 8)}`, ev, op, tg, ip: '127.0.0.1', d })
}

const ev = ref('')
const acct = ref('')
const from = ref('')
const to = ref('')
const applied = ref({ ev: '', acct: '', from: '', to: '' })
const page = ref(1)
const pageSize = ref(50)
const openId = ref<number | null>(null)
const rawOpen = ref<number | null>(null)
const summaryError = ref(false)
const listError = ref(false)

const all = computed(() => [...extra.value, ...seed.value])
const summaryRows = computed(() => {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime()
  return all.value.filter(r => new Date(`${r.t.slice(0, 10)}T00:00:00`).getTime() >= start)
})
const summary = computed(() => ({
  total: summaryRows.value.length,
  failures: summaryRows.value.filter(r => r.ev === '登录失败').length,
  locks: summaryRows.value.filter(r => r.ev === '账号锁定').length,
  changes: summaryRows.value.filter(r => ['自助修改密码', '管理员重置密码', '创建账号', '更新账号', '删除账号'].includes(r.ev)).length,
}))
const filtered = computed(() => listError.value ? [] : all.value.filter(r => {
  const day = r.t.slice(0, 10)
  return (!applied.value.ev || r.ev === applied.value.ev)
    && (!applied.value.acct || (r.op + r.tg).toLowerCase().includes(applied.value.acct.toLowerCase()))
    && (!applied.value.from || day >= applied.value.from)
    && (!applied.value.to || day <= applied.value.to)
}))
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))
const rows = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

function query() {
  applied.value = { ev: ev.value, acct: acct.value, from: from.value, to: to.value }
  page.value = 1
  listError.value = false
  toast('审计查询完成（演示）· 统计带仍保持近 7 天口径')
}
function reset() {
  ev.value = ''; acct.value = ''; from.value = ''; to.value = ''
  query()
}
function quickRange(days: number) {
  const end = new Date()
  const start = new Date()
  start.setDate(end.getDate() - (days - 1))
  from.value = day(start); to.value = day(end)
  query()
}
function changeSize(size: number) { pageSize.value = size; page.value = 1 }
function detailEntries(row: AuditRow) {
  const reason = row.d.match(/reason=([^，]+)/)?.[1]
  const remaining = row.d.match(/remaining_attempts=(\d+)/)?.[1]
  const entries: [string, string][] = [['event', row.ev], ['actor_username', row.op || '—'], ['target_username', row.tg || '—'], ['ip_address', row.ip || '—']]
  if (reason) entries.push(['reason', reason])
  if (remaining) entries.push(['remaining_attempts', remaining])
  if (row.d !== '—') entries.push(['detail', row.d])
  return entries
}
function rawJson(row: AuditRow) {
  return JSON.stringify({ event: row.ev, actor_username: row.op || null, target_username: row.tg || null, ip_address: row.ip || null, detail: row.d }, null, 2)
}
function tone(event: string) {
  if (event === '登录失败' || event === '账号锁定' || event === '删除账号') return 'err'
  if (event === '登录成功') return 'ok'
  if (event.includes('密码') || event === '更新账号') return 'warn'
  return 'mut'
}
</script>

<template>
  <UsersMock @audit="onAudit" />

  <MockFrame title="操作审计 · 筛选、分页与取证">
    <section class="summary">
      <div class="boundary"><b>发布后版式演示</b><span>近 7 天统计带与快捷区间不属于 c602573（已发布版本）发布基线。</span></div>
      <div v-if="summaryError" class="summary-error">统计不可用 <button class="m-btn" @click="summaryError = false">恢复统计</button></div>
      <template v-else>
        <div class="sc"><div class="v">{{ summary.total }}</div><div class="l">近 7 天事件</div></div>
        <div class="sc"><div class="v err">{{ summary.failures }}</div><div class="l">登录失败</div></div>
        <div class="sc"><div class="v warn">{{ summary.locks }}</div><div class="l">账号锁定</div></div>
        <div class="sc"><div class="v info">{{ summary.changes }}</div><div class="l">账号变更</div></div>
        <button class="m-btn" @click="summaryError = true">模拟统计失败</button>
      </template>
    </section>

    <div class="m-toolbar">
      <select v-model="ev" class="m-select"><option value="">全部事件</option><option v-for="e in AU_EVENTS" :key="e" :value="e">{{ e }}</option></select>
      <input v-model="acct" class="m-input" placeholder="操作者或目标账号" style="width:150px">
      <input v-model="from" type="date" class="m-input" aria-label="开始日期">
      <span class="m-label">至</span>
      <input v-model="to" type="date" class="m-input" aria-label="结束日期">
      <button class="m-btn" @click="reset">重置</button>
      <span class="grow"></span>
      <button class="m-btn pri" @click="query">查询</button>
    </div>
    <div class="m-toolbar">
      <span class="m-label">快捷区间</span>
      <button class="m-btn" @click="quickRange(1)">今日</button>
      <button class="m-btn" @click="quickRange(7)">近 7 天</button>
      <button class="m-btn" @click="quickRange(30)">近 30 天</button>
      <span class="grow"></span>
      <button class="m-btn" @click="listError = !listError">{{ listError ? '恢复列表' : '模拟列表失败' }}</button>
    </div>

    <div class="m-toolbar"><b>审计记录 <span class="m-label">共 {{ filtered.length }} 条</span></b><span class="grow"></span><button class="m-btn" @click="query">刷新</button></div>
    <div class="m-table-wrap">
      <table class="m-table">
        <thead><tr><th style="width:30px"></th><th>时间</th><th>事件</th><th>操作者</th><th>目标账号</th><th>IP</th><th>详情摘要</th></tr></thead>
        <tbody>
          <template v-for="r in rows" :key="r.id">
            <tr style="cursor:pointer" @click="openId = openId === r.id ? null : r.id">
              <td>{{ openId === r.id ? '▾' : '▸' }}</td><td class="num">{{ r.t }}</td>
              <td><span class="tag" :class="tone(r.ev)">{{ r.ev }}</span></td>
              <td>{{ r.op || '—' }}</td><td>{{ r.tg || '—' }}</td><td class="num">{{ r.ip || '—' }}</td>
              <td class="m-label">{{ r.d.length > 26 ? r.d.slice(0, 26) + '…' : r.d }}</td>
            </tr>
            <tr v-if="openId === r.id"><td></td><td colspan="6">
              <div class="detail-grid"><template v-for="entry in detailEntries(r)" :key="entry[0]"><b>{{ entry[0] }}</b><span>{{ entry[1] }}</span></template></div>
              <button class="m-btn" @click.stop="rawOpen = rawOpen === r.id ? null : r.id">{{ rawOpen === r.id ? '收起原始 JSON' : '原始 JSON' }}</button>
              <pre v-if="rawOpen === r.id" class="raw">{{ rawJson(r) }}</pre>
            </td></tr>
          </template>
          <tr v-if="!rows.length"><td colspan="7" class="empty">{{ listError ? '审计记录加载失败，请调整条件后重试' : '暂无符合条件的审计记录' }}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="m-toolbar" style="justify-content:flex-end;margin-top:10px">
      <span class="m-label">共 {{ filtered.length }} 条</span>
      <select class="m-select" :value="pageSize" @change="changeSize(Number($event.target.value))"><option :value="20">20 条/页</option><option :value="50">50 条/页</option><option :value="100">100 条/页</option></select>
      <button class="m-btn" :disabled="page <= 1" @click="page--">上一页</button>
      <span class="m-label">{{ page }} / {{ pageCount }}</span>
      <button class="m-btn" :disabled="page >= pageCount" @click="page++">下一页</button>
    </div>
    <div class="m-foot"><span>发布版默认每页 50 条；统计带与列表筛选解耦，快捷区间按当前日期回填。展开行可读明细与原始 JSON。</span></div>
  </MockFrame>
</template>

<style scoped>
.summary { display: flex; flex-wrap: wrap; gap: 10px; align-items: stretch; margin-bottom: 12px; padding: 12px; border: 1px solid var(--vp-c-border); border-radius: 10px; background: var(--vp-c-bg-soft); }
.boundary { flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 8px; color: var(--vp-c-text-2); font-size: 11px; }
.boundary b { color: var(--intro-warn); }
.summary .sc { flex: 1; min-width: 110px; }
.summary .v.err { color: var(--intro-err); }
.summary .v.warn { color: var(--intro-warn); }
.summary .v.info { color: var(--intro-info); }
.summary-error { display: flex; align-items: center; gap: 12px; color: var(--vp-c-text-2); font-size: 13px; }
.detail-grid { display: grid; grid-template-columns: minmax(120px, 200px) 1fr; gap: 6px 16px; padding: 8px 0; font-size: 12px; }
.detail-grid b { color: var(--vp-c-text-2); }
.raw { margin: 10px 0 0; padding: 12px; border-radius: 8px; background: var(--vp-c-bg-soft); color: var(--vp-c-text-1); font-size: 12px; white-space: pre-wrap; word-break: break-word; }
.empty { text-align: center; color: var(--vp-c-text-2); padding: 22px; }
</style>
