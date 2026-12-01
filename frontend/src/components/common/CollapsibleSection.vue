<template>
  <el-card shadow="never" class="section-card collapsible-section">
    <template #header>
      <!-- 视觉只留 caret：「收起/展开」是文案，删掉字符不等于删掉可访问名，
           所以它移进 aria-label（按名断言与读屏都还在）与 title（tooltip）。 -->
      <button
        type="button"
        class="cs-header"
        :aria-expanded="open"
        :aria-label="`${title} ${open ? '收起' : '展开'}`"
        :title="open ? '收起' : '展开'"
        @click="toggle"
      >
        <span class="cs-title">
          <slot name="title">{{ title }}</slot>
        </span>
        <span class="cs-extra" @click.stop>
          <slot name="header-extra" />
        </span>
        <el-icon class="cs-toggle" aria-hidden="true">
          <CaretTop v-if="open" />
          <CaretBottom v-else />
        </el-icon>
      </button>
    </template>
    <!-- v-if 而非 v-show：折叠时子图表容器尺寸为 0，
         initEchartsWhenReady 等待超时（5s）后不再初始化；
         重挂载可让子组件在容器可见时重新初始化 -->
    <div v-if="open" class="cs-body">
      <slot />
    </div>
  </el-card>
</template>

<script setup lang="ts">
/**
 * 可折叠区块卡。`title` 仍是字符串 prop（现有调用点一字不改照旧渲染）；
 * `#title` 插槽是给「标题里要放图标」的调用点开的出口——字符串属性装不下组件，
 * 没有这个出口，带 emoji 前缀的标题就只能删字符（实测补充 §「字符串属性装不下组件」）。
 *
 * @example
 * <CollapsibleSection title="阶段明细表" default-open />
 *
 * 标题要带图标时改走 #title 插槽；`title` prop 仍作为可访问名与兜底渲染，两者并存。
 */
import { ref } from 'vue'
import { CaretBottom, CaretTop } from '@element-plus/icons-vue'

const props = withDefaults(
  defineProps<{
    title: string
    defaultOpen?: boolean
  }>(),
  { defaultOpen: false },
)

const emit = defineEmits<{
  toggle: [open: boolean]
}>()

const open = ref(props.defaultOpen)

function toggle() {
  open.value = !open.value
  emit('toggle', open.value)
}
</script>

<style scoped>
.section-card {
  margin-bottom: 16px;
  border-radius: 8px;
}

.cs-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.cs-header:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
  border-radius: 4px;
}

.cs-title {
  font-weight: 600;
  font-size: var(--p-fs-base);
  color: var(--text);
}

.cs-extra {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.cs-extra:empty { display: none; }
.cs-extra + .cs-toggle { margin-left: 12px; }

.cs-toggle {
  font-size: var(--p-fs-small);
  color: var(--text-2);
  user-select: none;
}

.cs-toggle:hover {
  color: var(--brand);
}
</style>
