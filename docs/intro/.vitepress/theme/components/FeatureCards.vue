<script setup lang="ts">
import { computed } from 'vue'
import { FEATURES } from '../features'
const props = defineProps<{ k: string; accent?: string }>()
const items = computed(() => FEATURES[props.k] || [])
</script>

<template>
  <div class="feat" :style="{ '--fc-accent': accent || 'var(--vp-c-brand-1)' }">
    <div v-for="(f, i) in items" :key="i" class="fc" :data-feature-id="f.id" :id="f.id ? `feature-${f.id}` : undefined">
      <b>
        <span class="fi">{{ i + 1 }}</span>
        {{ f.t }}
        <span v-if="f.dev" class="tag warn fc-dev">开发中</span>
      </b>
      <p>{{ f.d }}</p>
      <div class="how"><em>怎么用：</em>{{ f.how }}</div>
    </div>
  </div>
</template>

<style scoped>
.fc-dev {
  margin-left: auto;
  padding: 0 6px;
  font-size: 10px;
}
</style>
