<script setup lang="ts">
import { computed, ref } from 'vue'
import type { WeightItemDto } from '../weightWorkspaceTypes'
import { OVERLAY_LIMIT, seriesKey } from '../weightWorkspaceTypes'

const props = defineProps<{ item: WeightItemDto; selected: string[] }>()
const emit = defineEmits<{ (e: 'update:selected', value: string[]): void }>()
const keyword = ref('')

const options = computed(() => props.item.series.map((s, index) => ({
  key: seriesKey(s, index), label: s.display, group: s.group,
})).filter((o) => !keyword.value.trim() || o.label.toLowerCase().includes(keyword.value.trim().toLowerCase())))

function toggle(key: string) {
  if (props.selected.includes(key)) emit('update:selected', props.selected.filter((k) => k !== key))
  else if (props.selected.length < OVERLAY_LIMIT) emit('update:selected', [...props.selected, key])
}
</script>

<template>
  <details class="weight-drilldown" data-testid="weight-drilldown">
    <summary>下钻叠加（{{ selected.length }}/{{ OVERLAY_LIMIT }}）</summary>
    <input
      v-model="keyword"
      class="drill-search"
      type="search"
      placeholder="搜索系列名…"
      :aria-label="`搜索 ${item.name} 系列`"
    >
    <ul class="drill-list">
      <li v-for="opt in options" :key="opt.key">
        <label class="drill-item" :class="{ 'is-checked': selected.includes(opt.key) }">
          <input
            type="checkbox"
            :checked="selected.includes(opt.key)"
            :disabled="!selected.includes(opt.key) && selected.length >= OVERLAY_LIMIT"
            :data-key="opt.key"
            @change="toggle(opt.key)"
          >
          <span class="drill-group">组{{ opt.group }}</span>
          <span class="drill-name">{{ opt.label }}</span>
        </label>
      </li>
    </ul>
  </details>
</template>

<style scoped>
.weight-drilldown {
  margin-top: 8px;
  padding-top: 6px;
  border-top: 1px dashed var(--border);
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}

.weight-drilldown summary {
  padding: 2px 0;
  font-weight: 600;
  color: var(--text-2);
  cursor: pointer;
}

.weight-drilldown summary:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.drill-search {
  width: 100%;
  height: 26px;
  margin: 6px 0;
  padding: 0 8px;
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-md);
  background: var(--bg-2);
  color: var(--text);
  font-size: var(--p-fs-micro);
}

.drill-search:focus {
  border-color: var(--brand);
  outline: none;
}

.drill-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  max-height: 116px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.drill-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 6px;
  border-radius: var(--p-radius-full);
  color: var(--text-2);
  cursor: pointer;
}

.drill-item.is-checked {
  color: var(--text);
  background: color-mix(in srgb, var(--brand) 8%, transparent);
}

.drill-item input[type='checkbox'] {
  margin: 0;
  accent-color: var(--brand);
}

.drill-group {
  color: var(--text-3);
}

.drill-name {
  max-width: 18ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
