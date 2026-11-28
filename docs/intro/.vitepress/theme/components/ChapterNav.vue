<script setup lang="ts">
defineProps<{
  items: Array<{ label: string; id: string }>
}>()
</script>

<template>
  <nav class="chapter-nav" aria-label="本页子章节导航">
    <a v-for="item in items" :key="item.id" :href="`#${item.id}`">
      <span>{{ item.label }}</span>
    </a>
  </nav>
</template>

<style scoped>
.chapter-nav {
  position: sticky;
  top: var(--vp-nav-height);
  z-index: 6;
  display: flex;
  gap: 4px;
  margin: 0 0 28px;
  padding: 7px;
  overflow-x: auto;
  border: 1px solid var(--vp-c-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--vp-c-bg) 92%, transparent);
  box-shadow: var(--vp-shadow-1);
  backdrop-filter: blur(12px);
  scrollbar-width: thin;
}
.chapter-nav a {
  flex: none;
  padding: 7px 12px;
  border-radius: 8px;
  color: var(--vp-c-text-2);
  font-size: 12.5px;
  font-weight: 650;
  text-decoration: none;
  white-space: nowrap;
  transition: color 0.18s, background-color 0.18s;
}
.chapter-nav a:hover {
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}
</style>
