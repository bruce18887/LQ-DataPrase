<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import MockFrame from './MockFrame.vue'
import { toast } from '../useUi'

interface DemoFile { id: number; name: string; product: string; program: string; batch: string; tag: string; format: string; size: string; created: string }
const users = [
  { id: 1, username: 'DEMO_USER_A', display: '演示用户 A', active: true, data: '1.24 GB', jobs: '186.0 MB', total: '1.42 GB' },
  { id: 2, username: 'DEMO_USER_B', display: '演示用户 B', active: true, data: '640.0 MB', jobs: '42.0 MB', total: '682.0 MB' },
  { id: 3, username: 'DEMO_ADMIN', display: '演示管理员', active: true, data: '12.4 MB', jobs: '0 B', total: '12.4 MB' },
  { id: 4, username: 'DEMO_DISABLED', display: '已停用账号', active: false, data: '—', jobs: '—', total: '—' },
]
const activeUsers = computed(() => users.filter(u => u.active))
const formats = ['CTA8290D', 'CTA8290DPlus', 'ETS88']
function makeFiles(ownerId: number, count: number): DemoFile[] {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1
    return { id: ownerId * 1000 + n, name: `DEMO_${ownerId === 2 ? 'CP' : 'FT'}_LOT${String.fromCharCode(65 + i % 4)}_${String(n).padStart(3, '0')}.csv`, product: i % 5 === 0 ? 'DEMO_P2' : 'DEMO_P1', program: `DEMO_PROG_${i % 3 + 1}`, batch: `DEMO_BATCH_${i % 4 + 1}`, tag: i % 2 ? 'DEMO_TAG_A' : 'DEMO_TAG_B', format: formats[i % formats.length], size: `${(180 + i * 37 % 520).toFixed(1)} KB`, created: `2026-11-${String(23 - i % 7).padStart(2, '0')} ${String(8 + i % 10).padStart(2, '0')}:${String(i * 7 % 60).padStart(2, '0')}` }
  })
}
const filesByOwner: Record<number, DemoFile[]> = { 1: makeFiles(1, 46), 2: makeFiles(2, 8), 3: makeFiles(3, 3) }
const ownerId = ref<number | null>(null)
const search = ref('')
const appliedSearch = ref('')
const page = ref(1)
const pageSize = ref(20)
const usersError = ref(false)
const filesError = ref(false)
const selectedUser = computed(() => users.find(u => u.id === ownerId.value) ?? null)
const ownerFiles = computed(() => ownerId.value === null ? [] : filesByOwner[ownerId.value] ?? [])
const filteredFiles = computed(() => filesError.value ? [] : ownerFiles.value.filter(f => !appliedSearch.value || `${f.name} ${f.product} ${f.program} ${f.batch} ${f.tag} ${f.format}`.toLowerCase().includes(appliedSearch.value.toLowerCase())))
const totalPages = computed(() => Math.max(1, Math.ceil(filteredFiles.value.length / pageSize.value)))
const pageRows = computed(() => filteredFiles.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const pageNumbers = computed(() => Array.from({ length: totalPages.value }, (_, i) => i + 1))
const formatStats = computed(() => { const counts = new Map<string, number>(); ownerFiles.value.forEach(f => counts.set(f.format, (counts.get(f.format) ?? 0) + 1)); return [...counts.entries()] })
const emptyText = computed(() => ownerId.value === null ? '请先选择一个用户' : filesError.value ? '文件清单加载失败，请稍后重试' : '该用户没有文件')
watch([ownerId, pageSize], () => { page.value = 1 })
function query() {
  if (ownerId.value === null) return toast('请先选择一个用户', 'warn')
  appliedSearch.value = search.value.trim()
  page.value = 1
  filesError.value = false
  toast(`查询完成（演示）· ${filteredFiles.value.length} 条`)
}
function refresh() { usersError.value = false; filesError.value = false; toast('已刷新用户占用与文件清单（演示）') }
function goPage(next: number) { page.value = Math.max(1, Math.min(totalPages.value, next)) }
</script>

<template>
  <MockFrame title="管理 · 跨用户文件（只读）">
    <div class="m-toolbar"><label class="m-label">用户<select v-model="ownerId" class="m-select" aria-label="选择要查看的用户"><option :value="null">请选择用户</option><option v-for="u in activeUsers" :key="u.id" :value="u.id">{{ u.username }}（{{ u.display }}）</option></select></label><input v-model="search" class="m-input" placeholder="文件名 / 测试程序 / 批次 / 标签" style="width:250px" @keyup.enter="query"><button class="m-btn pri" @click="query">查询</button><button class="m-btn" @click="refresh">刷新</button><span class="grow"></span><span class="tag ok">只读</span></div>
    <div class="m-toolbar"><span class="m-label">状态演示</span><button class="m-btn" @click="usersError = !usersError">{{ usersError ? '恢复用户清单' : '模拟用户清单失败' }}</button><button class="m-btn" @click="filesError = !filesError">{{ filesError ? '恢复文件清单' : '模拟文件清单失败' }}</button></div>
    <p v-if="usersError" class="error-hint">用户清单加载失败，可选账号暂不可用（点「刷新」重试）</p>
    <template v-if="selectedUser"><div class="m-strip"><div class="sc"><div class="v">{{ selectedUser.data }}</div><div class="l">数据体积</div></div><div class="sc"><div class="v">{{ selectedUser.jobs }}</div><div class="l">作业产物体积</div></div><div class="sc"><div class="v">{{ selectedUser.total }}</div><div class="l">总占用</div></div><div class="sc"><div class="v">{{ ownerFiles.length }}</div><div class="l">文件数 · 版式演示</div></div></div><div class="format-row"><span class="m-label">格式分布 · 发布后版式演示</span><span v-for="[format, count] in formatStats" :key="format" class="tag mut">{{ format }} <b>{{ count }}</b></span></div></template>
    <div v-else class="empty-hint">先选择一个启用用户，查看其占用与文件；初始未选时不显示空表结论。</div>
    <div class="m-table-wrap"><table class="m-table"><thead><tr><th>文件名</th><th>产品</th><th>格式</th><th>大小</th><th>上传时间</th></tr></thead><tbody><tr v-for="f in pageRows" :key="f.id"><td :title="f.name">{{ f.name }}</td><td>{{ f.product || '--' }}</td><td><span class="tag mut">{{ f.format }}</span></td><td class="num">{{ f.size }}</td><td class="num">{{ f.created }}</td></tr><tr v-if="!pageRows.length"><td colspan="5" class="empty">{{ emptyText }}</td></tr></tbody></table></div>
    <div v-if="selectedUser" class="pagination"><span class="m-label">共 {{ filteredFiles.length }} 条</span><label class="m-label">每页<select v-model.number="pageSize" class="m-select"><option :value="20">20</option><option :value="50">50</option><option :value="100">100</option></select></label><button class="m-btn" :disabled="page <= 1" @click="goPage(page - 1)">上一页</button><button v-for="n in pageNumbers" :key="n" class="m-btn" :class="{ pri: page === n }" @click="goPage(n)">{{ n }}</button><button class="m-btn" :disabled="page >= totalPages" @click="goPage(page + 1)">下一页</button><span class="m-label">第 {{ page }} / {{ totalPages }} 页</span></div>
    <div class="m-foot">只读边界：不提供查看 / 下载 / 删除 / 编辑。已发布版本 发布基线只有三格占用 KPI 与五列文件表；文件数、格式分布保留为版式演示，不计入发布功能。</div>
  </MockFrame>
</template>

<style scoped>
.format-row { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; margin: 0 0 12px; }
.empty-hint { margin-bottom: 12px; padding: 14px; border: 1px dashed var(--vp-c-border); border-radius: 10px; color: var(--vp-c-text-2); background: var(--vp-c-bg-soft); font-size: 13px; }
.error-hint { color: var(--intro-warn); font-size: 12px; }
.empty { text-align: center; color: var(--vp-c-text-2); padding: 22px; }
.pagination { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 7px; margin-top: 12px; }
.pagination .m-btn { padding: 4px 10px; }
.pagination .m-btn.pri { color: var(--vp-c-bg); }
</style>
