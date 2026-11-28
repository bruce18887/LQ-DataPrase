<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { BA_BATCHES } from '../data'
import { dialog, toast } from '../useUi'

type Row = { id: number; name: string; stage: string; program: string; product: string; sub: string; rows: number; cols: number; size: string; bytes: number; date: string; status: 'ready' | 'error' }
type Batch = { name: string; files: Row[]; registered: boolean; total: number; bytes: number }
const seed = (name: string, offset: number): Row[] => [1, 2].map((n, i) => ({
  id: offset + n, name: `${name}_${String(n).padStart(2, '0')}.csv`, stage: 'FT', program: 'CTA8290D', product: 'DEMO_P1', sub: i ? 'SUB1' : '—',
  rows: 100 + i * 20, cols: 271, size: i ? '312.8 KB' : '286.4 KB', bytes: i ? 320307 : 293273, date: `2026-11-${String(2 + i).padStart(2, '0')}`, status: 'ready',
}))
const batches = ref<Batch[]>([
  { name: 'BATCH_FT_2026Q4_A', files: seed('DEMO_LOTA', 201), registered: true, total: 2, bytes: 613580 },
  { name: 'BATCH_FT_2026Q4_B', files: seed('DEMO_LOTC', 211), registered: true, total: 2, bytes: 613580 },
  { name: 'SFTP_LOT_PENDING', files: [], registered: false, total: 3, bytes: 842300 },
])
const batchQuery = ref('')
const expanded = ref<Set<string>>(new Set(['BATCH_FT_2026Q4_A']))
const batchSelected = reactive<Record<string, Record<number, boolean>>>(Object.fromEntries(['BATCH_FT_2026Q4_A', 'BATCH_FT_2026Q4_B', 'SFTP_LOT_PENDING'].map(name => [name, {}])))
const batchSort = reactive<Record<string, { prop: 'cells' | 'bytes' | 'date'; dir: 1 | -1 }>>({})
const visibleBatches = computed(() => batches.value.filter(b => !batchQuery.value || b.name.toLowerCase().includes(batchQuery.value.toLowerCase())))
const registeredBatches = computed(() => visibleBatches.value.filter(b => b.registered))
const pendingBatches = computed(() => visibleBatches.value.filter(b => !b.registered))
const allExpanded = computed(() => registeredBatches.value.length > 0 && registeredBatches.value.every(b => expanded.value.has(b.name)))
const releasedFileCount = computed(() => batches.value.filter(b => b.registered).reduce((n, b) => n + b.total, 0))
const releasedBytes = computed(() => batches.value.filter(b => b.registered).reduce((n, b) => n + b.bytes, 0))
function toggleBatch(name: string) { const next = new Set(expanded.value); next.has(name) ? next.delete(name) : next.add(name); expanded.value = next }
function toggleAll() { expanded.value = allExpanded.value ? new Set() : new Set(registeredBatches.value.map(b => b.name)) }
function rowsOf(b: Batch) {
  const state = batchSort[b.name]
  if (!state) return b.files
  return [...b.files].sort((a, z) => {
    const av = state.prop === 'cells' ? a.rows * a.cols : state.prop === 'bytes' ? a.bytes : a.date
    const bv = state.prop === 'cells' ? z.rows * z.cols : state.prop === 'bytes' ? z.bytes : z.date
    return (typeof av === 'number' ? av - Number(bv) : String(av).localeCompare(String(bv))) * state.dir
  })
}
function changeBatchSort(b: Batch, prop: 'cells' | 'bytes' | 'date') { batchSort[b.name] = { prop, dir: batchSort[b.name]?.prop === prop && batchSort[b.name].dir === 1 ? -1 : 1 } }
function batchIds(b: Batch) { return Object.keys(batchSelected[b.name] || {}).filter(k => batchSelected[b.name][+k]).map(Number) }
function removeFromBatch(b: Batch, ids: number[]) {
  if (!ids.length) return
  dialog('移出批次', `<p>确定将 <b>${ids.length}</b> 个文件从批次「${b.name}」移出吗？</p><p>文件会恢复到单文件目录，批次与子批次归属清空。</p>`, [
    { label: '取消' }, { label: '移出', cls: 'pri', fn: () => { b.files = b.files.filter(f => !ids.includes(f.id)); b.total = b.files.length; batchSelected[b.name] = {}; toast(`已移出 ${ids.length} 个文件（演示）`) } },
  ])
}
function deleteReleasedBatch(b: Batch) {
  dialog(b.registered ? '确认删除批次' : '确认删除目录', `<p>确定删除「${b.name}」及其 <b>${b.total}</b> 个文件吗？</p><p>磁盘文件与数据库记录会一并移除，此操作不可恢复。</p>`, [
    { label: '取消' }, { label: '删除', cls: 'danger', fn: () => { batches.value = batches.value.filter(x => x !== b); toast('目录已删除（演示）', 'warn') } },
  ])
}
function importReleasedBatch(b: Batch) { b.registered = true; b.files = seed('DEMO_SFTP', 221); b.total = 3; expanded.value = new Set([...expanded.value, b.name]); toast(`批次「${b.name}」已导入（演示）`) }
function deleteReleasedSub(b: Batch, sub: string) {
  const count = b.files.filter(f => f.sub === sub).length
  dialog('确认删除子批次', `<p>确定删除子批次「${sub}」及其 ${count} 个文件吗？此操作不可恢复。</p>`, [
    { label: '取消' }, { label: '删除', cls: 'danger', fn: () => { b.files = b.files.filter(f => f.sub !== sub); b.total = b.files.length; toast('子批次已删除（演示）', 'warn') } },
  ])
}
const releasedSubs = (b: Batch) => [...new Set(b.files.map(f => f.sub).filter(s => s !== '—'))]

type DemoFile = [string, string, number, number, string]
type DemoCombination = {
  id: string
  name: string
  kind: 'batch' | 'lab' | null
  batchName: string
  files: DemoFile[]
}

const combinations = ref<DemoCombination[]>([
  ...BA_BATCHES.map((batch) => ({
    id: `batch-${batch.name}`,
    name: batch.name,
    kind: 'batch' as const,
    batchName: batch.name,
    files: batch.files as DemoFile[],
  })),
  {
    id: 'lab-debug',
    name: '实验室调试',
    kind: 'lab',
    batchName: '',
    files: [
      ['DEMO_LAB_A.csv', 'LOT-A', 100, 271, '286.4 KB'],
      ['DEMO_LAB_B.csv', 'LOT-A', 100, 271, '286.4 KB'],
    ],
  },
])

const activeId = ref(combinations.value[0]?.id ?? '')
const unassociatedBatches = ref<DemoCombination[]>([])
const current = computed(
  () => combinations.value.find((item) => item.id === activeId.value) ?? null,
)
const isBatch = computed(() => current.value?.kind === 'batch')

function select(id: string) {
  activeId.value = id
}

function createCombination() {
  const id = `lab-${Date.now()}`
  combinations.value.push({
    id,
    name: `新普通组合 ${combinations.value.length}`,
    kind: 'lab',
    batchName: '',
    files: [],
  })
  activeId.value = id
  toast('已新建普通组合（演示）')
}

function renameCombination() {
  if (!current.value) return
  const next = window.prompt('输入组合名', current.value.name)?.trim()
  if (!next || next === current.value.name) return
  current.value.name = next
  toast('组合已重命名（演示）')
}

function deleteCombination() {
  const target = current.value
  if (!target || target.kind === null) return
  const detail = target.kind === 'batch'
    ? '成员留在批次目录，并进入「未关联批次组合」。'
    : '成员恢复为未分组文件，在文件列表的组合筛选中可见。'
  dialog('删除组合', `<p>删除 <b>${target.name}</b> 后，${detail}</p>`, [
    { label: '取消' },
    {
      label: '删除',
      cls: 'danger',
      fn: () => {
        if (target.kind === 'batch') {
          unassociatedBatches.value.push(target)
        }
        combinations.value = combinations.value.filter((item) => item.id !== target.id)
        activeId.value = combinations.value[0]?.id ?? ''
        toast(target.kind === 'batch' ? '组合已删除，批次文件保留（演示）' : '组合已删除，文件恢复未分组（演示）', 'warn')
      },
    },
  ])
}

function reattachBatch(id: string) {
  const index = unassociatedBatches.value.findIndex((item) => item.id === id)
  if (index < 0) return
  const [batch] = unassociatedBatches.value.splice(index, 1)
  combinations.value.push(batch)
  activeId.value = batch.id
  toast('已补挂批次组合（演示）')
}

function notify(action: string) {
  toast(`${action}（演示）`)
}
</script>

<template>
  <MockFrame title="数据管理 · 批次数据">
    <section class="released-batch">
      <div class="batch-summary"><span>批次 <b>{{ registeredBatches.length }}</b></span><span>文件 <b>{{ releasedFileCount }}</b></span><span>总大小 <b>{{ (releasedBytes / 1024).toFixed(1) }} KB</b></span><span v-if="pendingBatches.length" class="pending">待导入目录 <b>{{ pendingBatches.length }}</b></span><span class="grow"></span><button class="m-btn" @click="toast('批次目录已刷新（演示）')">刷新</button></div>
      <div class="m-toolbar"><input v-model="batchQuery" class="m-input" style="width:230px" placeholder="按批次名称过滤…"><span v-if="batchQuery" class="m-label">匹配 {{ visibleBatches.length }} 条</span></div>
      <template v-if="pendingBatches.length"><h4>SFTP 下载目录（未导入）</h4><div v-for="b in pendingBatches" :key="b.name" class="batch-card pending-card"><div class="batch-head"><strong>{{ b.name }}</strong><span class="m-label">{{ b.total }} 个文件 · 842.3 KB</span><span class="grow"></span><button class="m-btn" @click="importReleasedBatch(b)">导入</button><button class="m-btn danger" @click="deleteReleasedBatch(b)">删除</button></div><div class="preview-files"><p>DEMO_SFTP_01.csv <span>286.4 KB</span></p><p>DEMO_SFTP_02.csv <span>312.8 KB</span></p><p>DEMO_SFTP_03.csv <span>243.1 KB</span></p><small>共 3 个文件，仅显示前 3 个</small></div></div></template>
      <div class="section-row"><h4>已导入批次</h4><button class="m-btn" @click="toggleAll">{{ allExpanded ? '全部折叠' : '全部展开' }}</button></div>
      <div v-for="b in registeredBatches" :key="b.name" class="batch-card">
        <div class="batch-head" role="button" tabindex="0" @click="toggleBatch(b.name)" @keydown.enter="toggleBatch(b.name)"><span>{{ expanded.has(b.name) ? '▾' : '▸' }}</span><strong>{{ b.name }}</strong><span class="m-label">{{ b.total }} 个文件</span><span class="m-label">613.6 KB</span><span class="m-label">240 行</span><span class="tag warn">CTA8290D</span><span class="tag info">DEMO_P1</span><span class="tag ok">FT</span><span class="tag">1 个子批次</span><span class="grow"></span><select v-if="releasedSubs(b).length" class="m-select" aria-label="选择要删除的子批次" @click.stop @change="deleteReleasedSub(b, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''"><option value="">删子批次…</option><option v-for="sub in releasedSubs(b)" :key="sub" :value="sub">{{ sub }}（{{ b.files.filter(f => f.sub === sub).length }} 个）</option></select><button class="m-btn tiny danger" @click.stop="deleteReleasedBatch(b)">删除批次</button></div>
        <div v-if="expanded.has(b.name)"><div v-if="batchIds(b).length" class="selection-bar">已选 {{ batchIds(b).length }} 个文件 <button class="m-btn" @click="removeFromBatch(b, batchIds(b))">移出选中的 {{ batchIds(b).length }} 个</button></div><div class="m-table-wrap"><table class="m-table batch-table"><thead><tr><th></th><th>文件名</th><th>阶段</th><th>测试程序</th><th>产品</th><th>子批次</th><th><button class="sort-btn" @click="changeBatchSort(b, 'cells')">行列 ↕</button></th><th><button class="sort-btn" @click="changeBatchSort(b, 'bytes')">大小 ↕</button></th><th><button class="sort-btn" @click="changeBatchSort(b, 'date')">测试日期 ↕</button></th><th>操作</th></tr></thead><tbody><tr v-for="f in rowsOf(b)" :key="f.id"><td><input v-model="batchSelected[b.name][f.id]" type="checkbox"></td><td><button class="file-link" @click="toast(`查看 ${f.name}（演示）`)">{{ f.name }}</button></td><td>{{ f.stage }}</td><td>{{ f.program }}</td><td>{{ f.product }}</td><td>{{ f.sub }}</td><td class="num">{{ f.rows }}×{{ f.cols }}</td><td class="num">{{ f.size }}</td><td>{{ f.date }}</td><td><button class="m-btn tiny" @click="toast(`查看 ${f.name}（演示）`)">查看</button> <button class="m-btn tiny" @click="removeFromBatch(b, [f.id])">移出</button></td></tr></tbody></table></div></div>
      </div>
      <div v-if="!visibleBatches.length" class="batch-empty">无匹配批次</div><div v-if="!batches.length" class="batch-empty">暂无批次数据 — 上传 ZIP 压缩包或在文件列表勾选单文件「组合为批次」会生成批次</div>
      <p class="boundary-note">已导入明细最多 500 条；当前样例未截断。统计大小 / 行数只覆盖已加载明细。所有操作仅限当前用户。</p>
    </section>
    <details class="dev-preview">
      <summary>开发中预览 · 两类组合与主从布局（不属于 发布版）</summary>
      <div class="combo-workspace">
      <section class="combo-card combo-list">
        <header class="combo-card-head">
          <div>
            <h3>组合列表</h3>
            <p>点击行切换当前范围</p>
          </div>
          <span>{{ combinations.length }} 个组合</span>
        </header>
        <div class="combo-rows">
          <button
            v-for="item in combinations"
            :key="item.id"
            type="button"
            class="combo-row"
            :class="{ active: item.id === activeId }"
            :aria-pressed="item.id === activeId"
            @click="select(item.id)"
          >
            <span class="combo-row-main">
              <span v-if="item.kind" class="combo-kind" :class="item.kind">
                {{ item.kind === 'batch' ? '批次组合' : '普通组合' }}
              </span>
              <strong>{{ item.name }}</strong>
            </span>
            <span class="combo-row-meta">{{ item.kind === 'batch' ? item.batchName : '—' }}</span>
            <span class="combo-row-count">{{ item.files.length }}</span>
          </button>
        </div>
      </section>

      <section v-if="current" class="combo-card combo-detail">
        <header class="combo-detail-head">
          <div>
            <span class="combo-label">当前组合</span>
            <div class="combo-title">
              <span v-if="current.kind" class="combo-kind" :class="current.kind">
                {{ current.kind === 'batch' ? '批次组合' : '普通组合' }}
              </span>
              <strong>{{ current.name }}</strong>
            </div>
            <p>{{ isBatch ? `批次目录：${current.batchName}` : '实验室数据分组' }}</p>
          </div>
          <div class="combo-scope">
            <strong>{{ current.files.length }} 个文件</strong>
            <span>当前范围</span>
          </div>
        </header>

        <div class="combo-actions">
          <button class="m-btn pri" @click="createCombination">新建普通组合</button>
          <button class="m-btn" @click="renameCombination">重命名</button>
          <button class="m-btn danger" @click="deleteCombination">删除组合</button>
        </div>

        <div v-if="!isBatch" class="combo-secondary">
          <div>
            <strong>存量文件归组</strong>
            <p>从未分组单文件中精确选择并归入普通组合。</p>
          </div>
          <button class="m-btn" @click="notify('已打开存量归组')">存量归组</button>
        </div>

        <div v-if="current.files.length" class="combo-actions report">
          <span>用当前组合打开</span>
          <button class="m-btn" @click="notify('已打开 Gage 配置')">Gage 配置</button>
          <button class="m-btn" @click="notify('已打开 Buyoff 配置')">Buyoff 配置</button>
        </div>

        <p v-if="isBatch" class="combo-note">
          批次组合的文件由批次导入维护，不能在组合页单文件上传或归组。
        </p>
      </section>
      <section v-else class="combo-card combo-detail">
        <p class="combo-empty">从左侧选择一个组合，或新建普通组合。</p>
      </section>
    </div>

    <section v-if="current" class="combo-files">
      <div class="combo-files-head">
        <strong>{{ current.name }} <span v-if="current.kind === 'batch'">批次号：—</span></strong>
        <span>{{ current.files.length }} 个文件</span>
      </div>
      <div class="m-table-wrap">
        <table class="m-table">
          <thead>
            <tr><th>文件</th><th>子批次</th><th>行 × 列</th><th>大小</th><th>操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="(file, index) in current.files" :key="`${current.id}-${index}`">
              <td>{{ file[0] }}</td>
              <td>{{ file[1] }}</td>
              <td class="num">{{ file[2] }} × {{ file[3] }}</td>
              <td class="num">{{ file[4] }}</td>
              <td><button class="m-btn" @click="notify(`已查看 ${file[0]}`)">查看</button></td>
            </tr>
            <tr v-if="!current.files.length">
              <td colspan="5" class="combo-empty">
                {{ current.kind === 'batch' ? '批次文件由批次导入维护。' : '从文件列表勾选单文件后归入此组合。' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="unassociatedBatches.length" class="combo-unassociated">
      <div>
        <strong>未关联批次组合</strong>
        <p>批次文件仍保留在来源目录，可一键补挂。</p>
      </div>
      <button
        v-for="batch in unassociatedBatches"
        :key="batch.id"
        type="button"
        class="m-btn"
        @click="reattachBatch(batch.id)"
      >
        补挂 {{ batch.name }}
      </button>
    </section>

    <details class="combo-source">
      <summary>来源批次目录（ZIP / SFTP）</summary>
      <p>物理批次仍独立管理；批次组合随导入自动创建，删除组合不会删除批次文件。</p>
    </details>
    </details>
  </MockFrame>
</template>

<style scoped>
.dev-preview {
  margin-top: 18px;
  padding: 12px;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px dashed var(--vp-c-border);
  border-radius: 10px;
}

.dev-preview > summary {
  cursor: pointer;
  font-size: 12px;
  font-weight: 700;
}

.dev-preview > .combo-workspace {
  margin-top: 12px;
}

.combo-workspace {
  display: grid;
  grid-template-columns: minmax(260px, 0.9fr) minmax(0, 1.2fr);
  gap: 14px;
  align-items: stretch;
}

.combo-card {
  overflow: hidden;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-border);
  border-radius: 12px;
}

.combo-card-head,
.combo-detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 15px;
  background: var(--vp-c-bg-soft);
  border-bottom: 1px solid var(--vp-c-border);
}

.combo-card-head h3,
.combo-title strong,
.combo-files-head strong {
  color: var(--vp-c-text-1);
  font-size: 14px;
}

.combo-card-head p,
.combo-detail-head p,
.combo-card-head > span,
.combo-label,
.combo-scope span,
.combo-secondary p,
.combo-actions > span {
  margin: 4px 0 0;
  color: var(--vp-c-text-2);
  font-size: 12px;
}

.combo-card-head > span {
  margin: 0;
  white-space: nowrap;
}

.combo-rows {
  display: grid;
}

.combo-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(90px, 0.7fr) 40px;
  gap: 10px;
  align-items: center;
  width: 100%;
  padding: 10px 15px;
  color: var(--vp-c-text-1);
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--vp-c-border);
  cursor: pointer;
  text-align: left;
}

.combo-row:last-child {
  border-bottom: 0;
}

.combo-row:hover,
.combo-row.active {
  background: color-mix(in srgb, var(--vp-c-brand-1) 8%, var(--vp-c-bg));
}

.combo-actions,
.combo-secondary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 11px 15px;
  border-bottom: 1px solid var(--vp-c-border);
}

.combo-secondary {
  justify-content: space-between;
}

.combo-secondary strong {
  color: var(--vp-c-text-1);
  font-size: 13px;
}

.combo-empty {
  padding: 22px;
  color: var(--vp-c-text-2);
  text-align: center;
}

.released-batch { margin-bottom: 18px; }
.batch-summary { display: flex; flex-wrap: wrap; gap: 14px; align-items: center; margin-bottom: 10px; padding: 10px 12px; background: var(--vp-c-bg-soft); border: 1px solid var(--vp-c-border); border-radius: 9px; font-size: 12px; }
.batch-summary b { color: var(--vp-c-brand-1); }
.batch-summary .pending, .pending b { color: var(--intro-warn); }
.released-batch h4 { margin: 14px 0 8px; color: var(--vp-c-text-1); font-size: 13px; }
.section-row { display: flex; justify-content: space-between; align-items: center; }
.batch-card { margin-bottom: 10px; padding: 10px; background: var(--vp-c-bg); border: 1px solid var(--vp-c-border); border-radius: 9px; }
.pending-card { border-left: 3px solid var(--intro-warn); }
.batch-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.batch-head[role='button'] { cursor: pointer; }
.preview-files { margin-top: 8px; padding: 6px 10px; background: var(--vp-c-bg-soft); border: 1px dashed var(--vp-c-border); border-radius: 7px; }
.preview-files p { display: flex; justify-content: space-between; margin: 4px 0; color: var(--vp-c-text-2); font-size: 12px; }
.preview-files small { color: var(--vp-c-text-3); }
.batch-table { min-width: 950px; }
.sort-btn, .file-link { padding: 0; color: var(--vp-c-brand-1); background: none; border: 0; cursor: pointer; }
.selection-bar { display: flex; gap: 10px; align-items: center; margin: 8px 0; padding: 7px 9px; background: var(--vp-c-bg-soft); border-radius: 7px; font-size: 12px; }
.batch-empty { padding: 28px; color: var(--vp-c-text-2); text-align: center; border: 1px dashed var(--vp-c-border); border-radius: 9px; }
.boundary-note { color: var(--vp-c-text-3); font-size: 11px; }

@media (max-width: 900px) {
  .combo-workspace {
    grid-template-columns: minmax(0, 1fr);
  }

  .combo-row {
    grid-template-columns: minmax(0, 1fr) 90px 36px;
  }
}

@media (max-width: 560px) {
  .combo-detail-head,
  .combo-secondary {
    align-items: stretch;
    flex-direction: column;
  }

  .combo-scope {
    justify-items: start;
  }

  .combo-row {
    grid-template-columns: minmax(0, 1fr) 36px;
  }

  .combo-row-meta {
    display: none;
  }
}
</style>
