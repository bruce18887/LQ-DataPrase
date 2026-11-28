<template>
  <span
    class="combination-kind-badge"
    :class="`is-${kind}`"
    data-testid="combination-kind-badge"
  >{{ label }}</span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  COMBINATION_KIND_LABELS,
  type CombinationKind,
} from '../../../../utils/combinationKind'

const props = defineProps<{ kind: CombinationKind }>()
const label = computed(() => COMBINATION_KIND_LABELS[props.kind])
</script>

<style scoped>
.combination-kind-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--p-radius-sm);
  font-size: var(--p-fs-micro);
  font-weight: var(--p-fw-bold);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.combination-kind-badge.is-batch {
  color: var(--brand);
  background: color-mix(in srgb, var(--brand) 13%, transparent);
}

.combination-kind-badge.is-lab {
  color: var(--text-2);
  background: color-mix(in srgb, var(--text-2) 12%, transparent);
}
</style>
