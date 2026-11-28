<script setup lang="ts">
import { computed, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { BA_BATCHES } from '../data'
import { dialog, toast } from '../useUi'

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
  <MockFrame title="数据管理 · 组合管理">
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
  </MockFrame>
</template>

<style scoped>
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

.combo-row:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: -2px;
}

.combo-row-main,
.combo-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  min-width: 0;
}

.combo-row-main strong,
.combo-title strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.combo-row.active .combo-row-main strong,
.combo-row.active .combo-title strong {
  color: var(--vp-c-brand-1);
}

.combo-kind {
  display: inline-flex;
  padding: 2px 7px;
  color: var(--vp-c-text-2);
  background: color-mix(in srgb, var(--vp-c-text-2) 12%, transparent);
  border-radius: 6px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.combo-kind.batch {
  color: var(--vp-c-brand-1);
  background: color-mix(in srgb, var(--vp-c-brand-1) 13%, transparent);
}

.combo-row-meta {
  overflow: hidden;
  color: var(--vp-c-text-2);
  font-family: Consolas, monospace;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.combo-row-count,
.combo-scope strong {
  color: var(--vp-c-text-1);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.combo-scope {
  display: grid;
  justify-items: end;
  gap: 4px;
  flex-shrink: 0;
}

.combo-scope strong {
  font-size: 18px;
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

.combo-actions.report {
  justify-content: flex-end;
}

.combo-note {
  margin: 12px 15px 15px;
  padding: 9px 11px;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-border);
  border-radius: 8px;
  font-size: 12px;
}

.combo-files {
  margin-top: 16px;
}

.combo-files-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.combo-files-head strong span,
.combo-files-head > span {
  color: var(--vp-c-text-2);
  font-size: 12px;
  font-weight: 400;
}

.combo-empty {
  padding: 22px;
  color: var(--vp-c-text-2);
  text-align: center;
}

.combo-unassociated {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 14px;
  padding: 12px 15px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-border);
  border-radius: 10px;
}

.combo-unassociated > div {
  margin-right: auto;
}

.combo-unassociated strong {
  color: var(--vp-c-text-1);
  font-size: 13px;
}

.combo-unassociated p {
  margin: 4px 0 0;
  color: var(--vp-c-text-2);
  font-size: 12px;
}

.combo-source {
  margin-top: 14px;
  padding: 12px 15px;
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-border);
  border-radius: 10px;
  font-size: 13px;
  font-weight: 600;
}

.combo-source summary {
  cursor: pointer;
}

.combo-source p {
  margin: 10px 0 0;
  color: var(--vp-c-text-2);
  font-size: 12px;
  font-weight: 400;
}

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
