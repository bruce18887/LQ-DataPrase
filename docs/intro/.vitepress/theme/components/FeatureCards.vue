<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vitepress'
import { FEATURES, FEATURE_GROUP_LABELS } from '../features'

const props = defineProps<{ k: string; accent?: string }>()
const route = useRoute()
const details = ref<HTMLDetailsElement | null>(null)
const items = computed(() => FEATURES[props.k] || [])
const label = computed(() => FEATURE_GROUP_LABELS[props.k] || props.k)
const number = computed(() => String(Object.keys(FEATURES).indexOf(props.k) + 1).padStart(2, '0'))
const newItems = computed(() => items.value.filter((item) => item.since))
const highlights = computed(() => items.value.slice(0, 3))

function openLinkedFeature() {
  if (typeof window === 'undefined') return
  nextTick(() => {
    const id = (route.hash || window.location.hash).replace(/^#/, '')
    if (!id.startsWith('feature-') || !details.value) return
    const target = document.getElementById(id)
    if (!target || !details.value.contains(target)) return
    details.value.open = true
    target.scrollIntoView({ block: 'center' })
  })
}

watch(() => route.hash, openLinkedFeature, { immediate: true })
onMounted(() => {
  openLinkedFeature()
  window.addEventListener('hashchange', openLinkedFeature)
})
onUnmounted(() => window.removeEventListener('hashchange', openLinkedFeature))
</script>

<template>
  <section class="feat" :data-feature-group="k" :style="{ '--fc-accent': accent || 'var(--vp-c-brand-1)' }">
    <article class="fc">
      <header class="fc-head">
        <span class="fc-number" aria-hidden="true">{{ number }}</span>
        <div>
          <span class="fc-eyebrow">功能组</span>
          <h3>{{ label }}</h3>
        </div>
        <span class="fc-count">{{ items.length }} 项能力</span>
      </header>
      <p class="fc-summary">{{ items[0]?.d }}</p>
      <div class="fc-highlights">
        <span v-for="item in highlights" :key="item.id">{{ item.t }}</span>
      </div>
      <div v-if="newItems.length" class="fc-new">
        <span class="fc-new-badge">NEW</span>
        <span>本版新增 {{ newItems.length }} 项</span>
        <span class="fc-new-names">{{ newItems.slice(0, 2).map((item) => item.t).join(' · ') }}</span>
      </div>
      <details ref="details" class="fc-details">
        <summary>
          <span>查看全部 {{ items.length }} 项能力</span>
          <span>说明与用法</span>
        </summary>
        <div class="fc-list">
          <div v-for="item in items" :key="item.id" class="fc-row" :data-feature-id="item.id" :id="`feature-${item.id}`">
            <div class="fc-row-head">
              <b>{{ item.t }}</b>
              <span v-if="item.since" class="tag ok fc-since">NEW · {{ item.since }}</span>
              <span v-if="item.dev" class="tag warn fc-dev">开发中</span>
            </div>
            <p>{{ item.d }}</p>
            <div class="how"><em>怎么用：</em>{{ item.how }}</div>
          </div>
        </div>
      </details>
    </article>
  </section>
</template>
