<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vitepress'

const props = defineProps<{
  items: Array<{ label: string; id: string }>
}>()

const route = useRoute()
const activeId = ref(props.items[0]?.id || '')
let frame = 0

function syncHash() {
  const id = decodeURIComponent((route.hash || window.location.hash).replace(/^#/, ''))
  if (props.items.some((item) => item.id === id)) activeId.value = id
}

function updateFromScroll() {
  const offset = 150
  let current = props.items[0]?.id || ''
  for (const item of props.items) {
    const target = document.getElementById(item.id)
    if (target && target.getBoundingClientRect().top <= offset) current = item.id
  }
  activeId.value = current
}

function onScroll() {
  if (frame) return
  frame = window.requestAnimationFrame(() => {
    frame = 0
    updateFromScroll()
  })
}

watch(() => route.hash, syncHash)
onMounted(() => {
  syncHash()
  updateFromScroll()
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('hashchange', syncHash)
})
onUnmounted(() => {
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('hashchange', syncHash)
  if (frame) window.cancelAnimationFrame(frame)
})
</script>

<template>
  <nav class="chapter-nav" aria-label="本页子章节导航">
    <span class="chapter-nav__label" aria-hidden="true">本页导航</span>
    <div class="chapter-nav__items">
      <a
        v-for="item in items"
        :key="item.id"
        :href="`#${item.id}`"
        :class="{ active: activeId === item.id }"
        :aria-current="activeId === item.id ? 'true' : undefined"
        @click="activeId = item.id"
      >{{ item.label }}</a>
    </div>
  </nav>
</template>

<style scoped>
.chapter-nav {
  position: sticky;
  top: calc(var(--vp-nav-height) + 12px);
  z-index: 6;
  display: inline-flex;
  max-width: 100%;
  align-items: center;
  gap: 8px;
  margin: 0 0 28px;
  padding: 5px;
  border: 1px solid var(--vp-c-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--vp-c-bg) 94%, transparent);
  box-shadow: 0 6px 18px color-mix(in srgb, var(--vp-c-text-1) 5%, transparent);
  backdrop-filter: blur(14px);
}
.chapter-nav__label {
  padding: 0 8px 0 10px;
  color: var(--vp-c-text-3);
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: .1em;
  white-space: nowrap;
}
.chapter-nav__items {
  display: flex;
  gap: 3px;
  overflow-x: auto;
  scrollbar-width: none;
}
.chapter-nav__items::-webkit-scrollbar { display: none; }
.chapter-nav a {
  flex: none;
  padding: 8px 14px;
  border-radius: 8px;
  color: var(--vp-c-text-2);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.2;
  text-decoration: none;
  white-space: nowrap;
  transition: color .18s, background-color .18s, box-shadow .18s;
}
.chapter-nav a:hover:not(.active) {
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
}
.chapter-nav a.active {
  background: var(--vp-c-brand-1);
  color: #fff;
  box-shadow: 0 3px 8px color-mix(in srgb, var(--vp-c-brand-1) 22%, transparent);
}
.dark .chapter-nav a.active { color: #151527; }
.chapter-nav a:focus-visible {
  outline: 3px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
@media (max-width: 640px) {
  .chapter-nav {
    display: flex;
    width: 100%;
    margin-inline: 0;
    border-radius: 10px;
  }
  .chapter-nav__label { display: none; }
  .chapter-nav__items { width: 100%; }
  .chapter-nav a { padding: 8px 12px; font-size: 12.5px; }
}
</style>
