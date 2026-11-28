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
        :title="maximized ? '还原图表' : '最大化图表'"
        :aria-label="maximized ? '还原图表' : '最大化图表'"
        @click="maximized = !maximized"
      >{{ maximized ? '⤡' : '⤢' }}</button>
    </header>
    <div class="spc-chart-frame__body">
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'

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
