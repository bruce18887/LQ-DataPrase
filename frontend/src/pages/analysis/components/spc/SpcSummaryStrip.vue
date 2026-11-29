<template>
  <div class="spc-summary" data-testid="spc-summary">
    <div
      v-for="item in items"
      :key="item.label"
      class="spc-summary__item"
    >
      <span class="spc-summary__label">{{ item.label }}</span>
      <span class="spc-summary__value" :class="item.tone ? `spc-summary__value--${item.tone}` : undefined">
        {{ item.value }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SpcCapabilityResponse, SpcImrResponse } from '../../../../types'
import {
  capabilitySummary,
  formatSpcMetric,
  imrSummary,
} from './spcPresentation'

const props = defineProps<{
  capability: SpcCapabilityResponse | null
  imr: SpcImrResponse | null
}>()

interface SummaryItem {
  label: string
  value: string
  tone?: 'warn' | 'danger'
}

const items = computed<SummaryItem[]>(() => {
  const cap = capabilitySummary(props.capability)
  const imr = imrSummary(props.imr)
  const specRange = cap && cap.lsl != null && cap.usl != null
    ? `[${formatSpcMetric(cap.lsl)}, ${formatSpcMetric(cap.usl)}]`
    : '—'
  const cpkLow = cap?.cpkMin ?? null
  const cpkBelow = cap != null && cpkLow != null && cpkLow < cap.cpkThreshold
  const result: SummaryItem[] = [
    { label: '参数', value: cap?.param ?? '—' },
    { label: '规格限', value: specRange },
    { label: '分桶', value: cap ? `${cap.bucketCount} 桶 × ${cap.bucketSize} 行` : '—' },
    { label: '有效值', value: cap ? String(cap.validValues) : '—' },
    { label: 'Cpk 最低', value: formatSpcMetric(cpkLow), tone: cpkBelow ? 'danger' : undefined },
    { label: 'Cpk 中位', value: formatSpcMetric(cap?.cpkMedian) },
    { label: '低阈值桶', value: cap ? `${cap.belowCount}/${cap.bucketCount}` : '—' },
    { label: '尾组', value: cap ? String(cap.tailCount) : '—' },
    { label: 'I 越限', value: imr ? String(imr.iViolations) : '—', tone: imr && imr.iViolations > 0 ? 'warn' : undefined },
    { label: 'MR 越限', value: imr ? String(imr.mrViolations) : '—', tone: imr && imr.mrViolations > 0 ? 'warn' : undefined },
  ]
  if (imr?.downsampled) {
    result.push({ label: '图表抽样', value: `${imr.returnedPoints}/${imr.totalPoints}` })
  }
  return result
})
</script>

<style scoped>
.spc-summary {
  display: flex;
  flex-wrap: nowrap;
  align-items: baseline;
  gap: 2px 18px;
  min-width: 0;
  padding: 6px 12px;
  overflow-x: auto;
  color: var(--text);
  background: var(--bg-3);
  border: 1px solid var(--border-2);
  border-radius: 6px;
  scrollbar-width: thin;
}

.spc-summary__item {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

.spc-summary__label {
  color: var(--text-2);
  font-size: var(--p-fs-micro);
}

.spc-summary__value {
  font-size: var(--p-fs-dense);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.spc-summary__value--warn {
  color: var(--warn);
}

.spc-summary__value--danger {
  color: var(--error);
}
</style>
