<script setup lang="ts">
import { computed } from 'vue'
import { ArrowDown } from '@element-plus/icons-vue'
import type { WorkspaceSourceInput } from '../../../api/weight'
import type { GroupNames, WeightSourceDto, WeightWorkspaceDocDto } from '../weightWorkspaceTypes'
import { groupLabel, isCompareMode } from '../weightWorkspaceTypes'
import WeightActionButton from './WeightActionButton.vue'
import WeightSourceList from './WeightSourceList.vue'

const props = defineProps<{
  sources: WorkspaceSourceInput[]
  docSources: WeightSourceDto[]
  doc: WeightWorkspaceDocDto
  groupNames: GroupNames
  showMean: boolean
  showLegend: boolean
  busy: boolean
  reportTitle: string
}>()
const emit = defineEmits<{
  (e: 'pick'): void
  (e: 'remove', id: string): void
  (e: 'set-group', id: string, group: 1 | 2): void
  (e: 'update:group-names', value: GroupNames): void
  (e: 'update:report-title', value: string): void
  (e: 'toggle-mean'): void
  (e: 'toggle-legend'): void
  (e: 'clear-all'): void
  (e: 'export-command', command: string): void
}>()

/** 概要行：v2 的计数都在 `doc.counters` 上，DUT 只有 datalog 才有。 */
const summary = computed(() => {
  const d = props.doc
  const dut = d.counters.dut ? ` · ${d.counters.dut} DUT` : ''
  return `${d.counters.items} 项 · ${d.counters.series} 系列 · ${d.code_max + 1} Code${dut}`
})

/** 对比模式才出现「按组导出 Trim Table」与可用的对比 CSV；datalog CSV 需要至少一个 datalog 源。 */
const compareMode = computed(() => isCompareMode(props.doc))
const hasDatalog = computed(() => props.doc.sources.some((s) => s.kind === 'datalog'))

/** 组名是受控输入：逐字 emit 新对象，父级写入 store（导出与图例共用）。 */
function onName(group: 1 | 2, value: string | number) {
  emit('update:group-names', { ...props.groupNames, [group]: String(value) })
}
</script>

<template>
  <section class="weight-workspace">
    <div class="weight-workspace-main">
      <div class="file-badge" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
          <path d="M14 3v6h6" />
          <path d="m8 14 2.5 2.5L16 11" />
        </svg>
      </div>

      <div class="file-info">
        <div class="file-title">
          <span class="file-name" :title="sources.map((s) => s.name).join('、')">{{ sources.length }} 个文件</span>
          <span class="file-tag">已载入</span>
        </div>
        <div class="file-meta">
          <span class="num">{{ summary }}</span>
          <span class="sep">·</span>
          <span class="privacy">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="4" y="11" width="16" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
            仅本页使用，不写入数据库
          </span>
        </div>
      </div>

      <div class="weight-workspace-actions">
        <span v-if="busy" class="busy-hint">处理中…</span>
        <WeightActionButton data-testid="weight-pick" @click="emit('pick')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 7h6l2 2h10v10H3z" />
          </svg>
          添加文件…
        </WeightActionButton>

        <button
          type="button"
          class="ws-switch"
          :class="{ on: showMean }"
          role="switch"
          :aria-checked="showMean"
          data-testid="weight-mean-switch"
          @click="emit('toggle-mean')"
        >
          <span>显示均值</span>
          <i aria-hidden="true" />
        </button>

        <button
          type="button"
          class="ws-switch"
          :class="{ on: showLegend }"
          role="switch"
          :aria-checked="showLegend"
          data-testid="weight-legend-switch"
          @click="emit('toggle-legend')"
        >
          <span>显示图例</span>
          <i aria-hidden="true" />
        </button>

        <!-- 清空整个工作区（与筛选区「清空」只清测试项可见性不同，文案刻意不合并）。 -->
        <WeightActionButton
          data-testid="weight-clear-all"
          @click="emit('clear-all')"
        >
          清空文件
        </WeightActionButton>

        <el-input
          class="report-title-input"
          :model-value="reportTitle"
          data-testid="weight-report-title"
          placeholder="报告标题（默认 Trim Weight 报告）"
          @update:model-value="(v: string) => $emit('update:report-title', v)"
        />

        <el-dropdown trigger="click" :disabled="busy" @command="(cmd: string) => emit('export-command', cmd)">
          <WeightActionButton variant="primary" data-testid="weight-export-menu" :disabled="busy">
            导出<el-icon aria-hidden="true"><ArrowDown /></el-icon>
          </WeightActionButton>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="xlsx" data-testid="weight-export-xlsx">导出 Excel</el-dropdown-item>
              <el-dropdown-item command="trimtable-all" data-testid="weight-export-trimtable">
                导出 Trim Table（全部）
              </el-dropdown-item>
              <el-dropdown-item v-if="compareMode" command="trimtable-1" data-testid="weight-export-trimtable-g1">
                导出 Trim Table（{{ groupLabel(groupNames, 1) }}）
              </el-dropdown-item>
              <el-dropdown-item v-if="compareMode" command="trimtable-2" data-testid="weight-export-trimtable-g2">
                导出 Trim Table（{{ groupLabel(groupNames, 2) }}）
              </el-dropdown-item>
              <el-dropdown-item command="compare-csv" :disabled="!compareMode" data-testid="weight-export-compare-csv">
                导出对比 CSV
              </el-dropdown-item>
              <el-dropdown-item command="datalog-csv" :disabled="!hasDatalog" data-testid="weight-export-datalog-csv">
                导出 datalog 权重 CSV
              </el-dropdown-item>
              <el-dropdown-item command="report" data-testid="weight-export-report">导出 HTML 报告</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>

    <WeightSourceList
      :sources="sources"
      :doc-sources="docSources"
      :busy="busy"
      @remove="(id) => emit('remove', id)"
      @set-group="(id, group) => emit('set-group', id, group)"
    />

    <div class="weight-groups-row">
      <span class="groups-title">组名</span>
      <el-input
        class="group-name-input"
        size="small"
        :model-value="groupNames[1]"
        data-testid="weight-group1-name"
        placeholder="组1"
        @update:model-value="onName(1, $event)"
      />
      <el-input
        class="group-name-input"
        size="small"
        :model-value="groupNames[2]"
        data-testid="weight-group2-name"
        placeholder="组2"
        @update:model-value="onName(2, $event)"
      />
      <span class="groups-hint">用于对比图例与导出</span>
    </div>
  </section>
</template>

<style scoped>
.weight-workspace {
  padding: 14px 16px 12px;
  border: 1px solid var(--border);
  border-radius: var(--p-radius-lg);
  background: var(--card);
  box-shadow: var(--shadow-sm);
}

.weight-workspace-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.file-badge {
  display: grid;
  place-items: center;
  flex: 0 0 38px;
  width: 38px;
  height: 38px;
  border: 1px solid color-mix(in srgb, var(--brand) 26%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--brand) 12%, transparent);
  color: var(--brand);
}

.file-badge svg {
  width: 20px;
  height: 20px;
}

.file-info {
  min-width: 0;
}

.file-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.file-name {
  max-width: 44ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--p-fs-lead);
  font-weight: 700;
  color: var(--text);
}

.file-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border: 1px solid color-mix(in srgb, var(--success) 32%, transparent);
  border-radius: var(--p-radius-full);
  background: color-mix(in srgb, var(--success) 13%, transparent);
  color: var(--success);
  font-size: var(--p-fs-micro);
  font-weight: 700;
  white-space: nowrap;
}

.file-tag::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--success);
}

/* night 的 --success 是深青绿，压在同色 13% 底上 11px 小字偏暗；用亮档承载文字与圆点。 */
:global([data-theme='night']) .file-tag {
  color: var(--success-2);
  border-color: color-mix(in srgb, var(--success-2) 32%, transparent);
}

:global([data-theme='night']) .file-tag::before {
  background: var(--success-2);
}

.file-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 3px;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

.file-meta .sep {
  color: var(--text-3);
}

.privacy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.privacy svg {
  width: 11px;
  height: 11px;
  color: var(--text-3);
}

.weight-workspace-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.busy-hint {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}

.ws-switch {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  cursor: pointer;
}

.ws-switch i {
  position: relative;
  width: 32px;
  height: 18px;
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-full);
  background: var(--bg-3);
  transition: background 0.18s;
}

.ws-switch i::after {
  content: '';
  position: absolute;
  top: 1px;
  left: 1px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--card);
  box-shadow: var(--shadow-sm);
  transition: transform 0.18s;
}

.ws-switch.on i {
  border-color: transparent;
  background: var(--grad-brand);
}

.ws-switch.on i::after {
  transform: translateX(14px);
}

:global([data-theme='night']) .ws-switch.on i::after {
  background: var(--p-slate-950);
}

.ws-switch:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.weight-groups-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.groups-title {
  font-size: var(--p-fs-small);
  font-weight: 700;
  color: var(--text);
}

.group-name-input {
  width: 150px;
}

.report-title-input {
  width: 200px;
}

.groups-hint {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}

@media (max-width: 900px) {
  .weight-workspace-actions {
    margin-left: 0;
    width: 100%;
  }

  .file-name {
    max-width: 30ch;
  }
}
</style>
