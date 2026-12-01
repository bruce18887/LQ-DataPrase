<template>
  <section
    class="spc-chart-frame"
    :class="{ 'is-maximized': maximized }"
    :data-testid="testId"
  >
    <header class="spc-chart-frame__head">
      <div class="spc-chart-frame__heading">
        <h3>{{ title }}</h3>
        <p v-if="subtitle" class="spc-chart-frame__subtitle">{{ subtitle }}</p>
      </div>
      <button
        v-if="maximizable"
        type="button"
        class="spc-chart-frame__max"
        data-testid="spc-chart-frame-max"
        :title="maximized ? '还原图表' : '最大化图表'"
        :aria-label="maximized ? '还原图表' : '最大化图表'"
        @click="maximized = !maximized"
      ><CollapseGlyph v-if="maximized" /><ExpandGlyph v-else /></button>
    </header>
    <div class="spc-chart-frame__body">
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
// 最大化 / 还原两态的对角双箭头替身（2026-09-06「字形不动」，只摆脱字体回退）
import CollapseGlyph from '../../../../components/icons/CollapseGlyph.vue'
import ExpandGlyph from '../../../../components/icons/ExpandGlyph.vue'

withDefaults(defineProps<{
  title: string
  subtitle?: string
  maximizable?: boolean
  testId?: string
}>(), {
  maximizable: true,
  testId: 'spc-chart-frame',
})

const maximized = ref(false)
</script>
