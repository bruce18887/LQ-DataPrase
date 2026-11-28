<script setup lang="ts">
import { computed, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { AU_EVENTS, AU_SEED } from '../data'
import { toast } from '../useUi'

interface Row { id: number; t: string; ev: string; op: string; tg: string; ip: string; d: string }
const now = new Date()
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const shift = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(2026, 10, 12).getTime()) / 86400000)
const seed: Row[] = AU_SEED.map((r, i) => { const d = new Date(`${r.t.slice(0, 10)}T00:00:00`); d.setDate(d.getDate() + shift); return { ...r, id: i + 1, t: `${day(d)}${r.t.slice(10)}` } })
const ev = ref('')
const acct = ref('')
const from = ref('')
const to = ref('')
const applied = ref({ ev: '', acct: '', from: '', to: '' })
const page = ref(1)
const pageSize = ref(50)
const openId = ref<number | null>(null)
const errored = ref(false)
const filtered = computed(() => errored.value ? [] : seed.filter(r => (!applied.value.ev || r.ev === applied.value.ev) && (!applied.value.acct || `${r.op}${r.tg}`.toLowerCase().includes(applied.value.acct.toLowerCase())) && (!applied.value.from || r.t.slice(0, 10) >= applied.value.from) && (!applied.value.to || r.t.slice(0, 10) <= applied.value.to)))
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))
const rows = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
function query() { applied.value = { ev: ev.value, acct: acct.value.trim(), from: from.value, to: to.value }; page.value = 1; errored.value = false; toast('审计查询完成（演示）') }
function reset() { ev.value = ''; acct.value = ''; from.value = ''; to.value = ''; query() }
function changeSize(size: number) { pageSize.value = size; page.value = 1 }
function raw(row: Row) { return JSON.stringify({ created_at: row.t, event: row.ev, actor_username: row.op || null, target_username: row.tg || null, ip_address: row.ip || null, detail: row.d }, null, 2) }
</script>

<template>
  <MockFrame title="操作审计">
    <div class="m-toolbar"><select v-model="ev" class="m-select"><option value="">全部事件</option><option v-for="e in AU_EVENTS" :key="e" :value="e">{{ e }}</option></select><input v-model="acct" class="m-input" placeholder="操作者或目标账号" maxlength="150" style="width:160px"><input v-model="from" type="date" class="m-input" aria-label="开始日期"><span class="m-label">至</span><input v-model="to" type="date" class="m-input" aria-label="结束日期"><button class="m-btn" @click="reset">重置</button><span class="grow"></span><button class="m-btn pri" @click="query">查询</button></div>
    <div class="m-toolbar"><span class="m-label">十类事件；默认每页 50 条。</span><span class="grow"></span><button class="m-btn" @click="errored = !errored">{{ errored ? '恢复列表' : '模拟加载失败' }}</button></div>
    <div class="m-table-wrap"><table class="m-table"><thead><tr><th style="width:30px"></th><th>时间</th><th>事件</th><th>操作者</th><th>目标账号</th><th>IP</th><th>详情摘要</th></tr></thead><tbody><template v-for="r in rows" :key="r.id"><tr style="cursor:pointer" @click="openId = openId === r.id ? null : r.id"><td>{{ openId === r.id ? '▾' : '▸' }}</td><td class="num">{{ r.t }}</td><td><span class="tag" :class="r.ev === '登录失败' || r.ev === '账号锁定' ? 'err' : r.ev === '登录成功' ? 'ok' : 'mut'">{{ r.ev }}</span></td><td>{{ r.op || '—' }}</td><td>{{ r.tg || '—' }}</td><td class="num">{{ r.ip || '—' }}</td><td class="m-label">{{ r.d.length > 26 ? r.d.slice(0, 26) + '…' : r.d }}</td></tr><tr v-if="openId === r.id"><td></td><td colspan="6"><pre class="raw">{{ raw(r) }}</pre></td></tr></template><tr v-if="!rows.length"><td colspan="7" class="empty">{{ errored ? '审计记录加载失败，请调整条件后重试' : '暂无符合条件的审计记录' }}</td></tr></tbody></table></div>
    <div class="m-toolbar" style="justify-content:flex-end"><span class="m-label">共 {{ filtered.length }} 条</span><select class="m-select" :value="pageSize" @change="changeSize(Number(($event.target as HTMLSelectElement).value))"><option :value="20">20 条/页</option><option :value="50">50 条/页</option><option :value="100">100 条/页</option></select><button class="m-btn" :disabled="page <= 1" @click="page--">上一页</button><span class="m-label">{{ page }} / {{ pageCount }}</span><button class="m-btn" :disabled="page >= pageCount" @click="page++">下一页</button></div>
    <div class="m-foot">查询回到第 1 页；失败保留筛选并与真实空态分开。展开行显示未打码的原始 detail JSON；审计表只读。</div>
  </MockFrame>
</template>

<style scoped>
.raw { margin: 8px 0; padding: 10px; border-radius: 7px; background: var(--vp-c-bg-soft); white-space: pre-wrap; word-break: break-word; font-size: 11px; }
.empty { text-align: center; color: var(--vp-c-text-2); padding: 22px; }
</style>
