<script setup lang="ts">
withDefaults(
  defineProps<{
    kicker: string
    title: string
    summary: string
    meta?: string[]
    accent?: string
  }>(),
  {
    meta: () => [],
    accent: 'var(--vp-c-brand-1)',
  },
)
</script>

<template>
  <header class="doc-header" :style="{ '--doc-accent': accent }">
    <div class="doc-kicker"><span aria-hidden="true"></span>{{ kicker }}</div>
    <h1>{{ title }}</h1>
    <p class="doc-summary">{{ summary }}</p>
    <div v-if="meta.length" class="doc-meta">
      <span v-for="item in meta" :key="item">{{ item }}</span>
    </div>
  </header>
</template>

<style scoped>
.doc-header {
  position: relative;
  margin: 0 0 24px;
  padding: 0 0 24px;
  border-bottom: 1px solid var(--vp-c-border);
}
.doc-header::after {
  content: "";
  position: absolute;
  left: 0;
  bottom: -1px;
  width: 72px;
  height: 3px;
  border-radius: 2px;
  background: var(--doc-accent);
}
.doc-kicker {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 12px;
  color: var(--doc-accent);
  font-size: 11.5px;
  font-weight: 800;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
.doc-kicker span {
  width: 24px;
  height: 2px;
  border-radius: 2px;
  background: currentColor;
}
.doc-header h1 {
  margin: 0;
  color: var(--vp-c-text-1);
  font-size: clamp(36px, 3.4vw, 48px);
  font-weight: 850;
  letter-spacing: -0.035em;
  line-height: 1.14;
}
.doc-summary {
  max-width: 780px;
  margin: 14px 0 0;
  color: var(--vp-c-text-2);
  font-size: 16px;
  line-height: 1.85;
}
.doc-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin-top: 14px;
}
.doc-meta span {
  padding: 3px 9px;
  border: 1px solid color-mix(in srgb, var(--doc-accent) 30%, var(--vp-c-border));
  border-radius: 999px;
  background: color-mix(in srgb, var(--doc-accent) 7%, var(--vp-c-bg));
  color: var(--doc-accent);
  font-size: 11.5px;
  font-weight: 700;
}
</style>
