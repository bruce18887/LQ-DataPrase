<script setup lang="ts">
import { describeSourceError } from '../composables/weightErrorText'
import type { WeightSourceDto } from '../weightWorkspaceTypes'
import type { WorkspaceSourceInput } from '../../../api/weight'

const props = defineProps<{
  sources: WorkspaceSourceInput[]
  docSources: WeightSourceDto[]
  busy: boolean
}>()
const emit = defineEmits<{
  (e: 'remove', id: string): void
  (e: 'set-group', id: string, group: 1 | 2): void
}>()

const KIND_LABEL: Record<string, string> = {
  trimtable: 'Trim Table', datalog: 'datalog', weight_table: '权重表',
}
function metaOf(src: WorkspaceSourceInput): WeightSourceDto | undefined {
  return props.docSources.find((d) => d.id === src.id)
}
function statusText(src: WorkspaceSourceInput): string {
  const d = metaOf(src)
  if (!d) return props.busy ? '解析中…' : ''
  if (!d.ok) return d.error ? describeSourceError(d.error.code, d.error.fields ?? {}) : '解析失败'
  const dut = d.dut_count != null ? ` · ${d.dut_count} DUT` : ''
  return `${d.items.length} 项 · ${d.series_count} 系列${dut}`
}
</script>

<template>
  <ul class="weight-source-list" data-testid="weight-source-list">
    <li
      v-for="src in sources"
      :key="src.id"
      class="weight-source"
      :data-source-id="src.id"
      :class="{ 'is-error': metaOf(src) && !metaOf(src)!.ok }"
    >
      <span class="source-kind">{{ KIND_LABEL[metaOf(src)?.kind ?? ''] ?? '…' }}</span>
      <span class="source-name" :title="src.name">{{ src.name }}</span>
      <span class="source-status">{{ statusText(src) }}</span>
      <span class="source-groups">
        <button
          v-for="g in ([1, 2] as const)"
          :key="g"
          type="button"
          class="source-group-btn"
          :class="{ 'is-checked': src.group === g }"
          :aria-pressed="src.group === g"
          @click="emit('set-group', src.id, g)"
        >组{{ g }}</button>
      </span>
      <button
        type="button"
        class="source-remove"
        :aria-label="`移除 ${src.name}`"
        @click="emit('remove', src.id)"
      >×</button>
    </li>
  </ul>
</template>

<style scoped>
.weight-source-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 12px 0 0;
  padding: 10px 0 0;
  border-top: 1px solid var(--border);
  list-style: none;
}

.weight-source {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: var(--p-radius-md);
  background: var(--card);
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}

.source-kind {
  flex: 0 0 auto;
  padding: 1px 6px;
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-xs);
  background: var(--bg-2);
  color: var(--text-2);
  font-weight: 700;
  white-space: nowrap;
}

.source-name {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
}

.source-status {
  flex: 0 1 auto;
  max-width: 42ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

.is-error .source-status {
  color: var(--error);
}

.source-groups {
  display: inline-flex;
  flex: 0 0 auto;
  gap: 4px;
}

.source-group-btn {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-full);
  background: transparent;
  color: var(--text-2);
  font-size: var(--p-fs-micro);
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.12s, color 0.12s, background 0.12s;
}

.source-group-btn:hover {
  border-color: var(--brand);
  color: var(--text);
}

.source-group-btn.is-checked {
  border-color: var(--brand);
  background: color-mix(in srgb, var(--brand) 10%, transparent);
  color: var(--brand);
}

.source-group-btn:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.source-remove {
  flex: 0 0 auto;
  padding: 2px 4px;
  border: 0;
  border-radius: var(--p-radius-xs);
  background: transparent;
  color: var(--text-3);
  font-size: var(--p-fs-small);
  line-height: 1;
  cursor: pointer;
}

.source-remove:hover {
  color: var(--error);
}

.source-remove:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}
</style>
