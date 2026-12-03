<template>
  <span class="col-filter" :class="{ 'col-filter-active': isActive }" @click.stop>
    <el-popover
      v-model:visible="popVisible"
      :width="210"
      trigger="click"
      placement="bottom-start"
      popper-class="col-filter-popper"
    >
      <template #reference>
        <el-button
          text
          size="small"
          class="col-filter-btn"
          :title="isActive ? `清除${label}筛选` : `筛选${label}`"
          :aria-label="`筛选${label}`"
          :data-testid="`col-filter-btn-${testid}`"
        >
          <el-icon :size="13">
            <Filter :class="{ 'filter-icon-active': isActive }" />
          </el-icon>
        </el-button>
      </template>

      <!-- 下拉模式 -->
      <div v-if="mode === 'select'" class="col-filter-body">
        <el-select
          :model-value="modelValue || ''"
          filterable
          clearable
          size="small"
          :placeholder="`全部${label}`"
          :data-testid="`col-filter-select-${testid}`"
          @change="onSelectChange"
        >
          <el-option v-for="opt in options" :key="opt" :label="opt" :value="opt" />
        </el-select>
        <div class="col-filter-actions">
          <el-button
            v-if="isActive"
            size="small"
            text
            type="primary"
            :data-testid="`col-filter-clear-${testid}`"
            @click="clear"
          >清除筛选</el-button>
        </div>
      </div>

      <!-- 文本模式 -->
      <div v-else class="col-filter-body">
        <el-input
          v-model="text"
          size="small"
          clearable
          :placeholder="`包含…`"
          :data-testid="`col-filter-input-${testid}`"
          @input="onInputDebounced"
          @keyup.enter="onInputNow"
        >
          <template #prefix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>
        <div class="col-filter-actions">
          <el-button
            v-if="isActive"
            size="small"
            text
            type="primary"
            :data-testid="`col-filter-clear-${testid}`"
            @click="clear"
          >清除筛选</el-button>
        </div>
      </div>
    </el-popover>
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Filter, Search } from '@element-plus/icons-vue'

const props = withDefaults(defineProps<{
  /** 当前筛选值（'' = 未激活） */
  modelValue: string
  /** select: 下拉（产品/格式/标签）；input: 文本 contains */
  mode: 'select' | 'input'
  /** select 模式的候选项 */
  options?: string[]
  /** 表头列名（用于 aria/提示） */
  label: string
  /** 测试定位 id */
  testid: string
}>(), {
  options: () => [],
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const popVisible = ref(false)
const isActive = computed(() => props.modelValue !== '' && props.modelValue != null)

// 本地文本是「正在输入」的值，始终与 el-input 同步；防抖只决定何时交给父组件。
// 不能把 el-input 直接受控于 modelValue：Element Plus 每次 input 后会 await nextTick
// 再 setNativeInputValue()，把原生值回写成当前 modelValue，而 modelValue 只在防抖
// 窗口后才更新 ⇒ 逐字输入会被逐字回退（实测只剩最后一个字符）。
// 500ms 与工具栏搜索同口径：常速输入（约 200–350ms/键）不在字间发请求，
// 停顿才发；300ms 会在慢速输入时每键触发一次整表刷新，叠出卡顿。
const text = ref(props.modelValue || '')

watch(() => props.modelValue, (value) => {
  const next = value || ''
  if (next !== text.value) text.value = next
})

let debounceTimer: ReturnType<typeof setTimeout> | undefined

function onSelectChange(value: string | number | undefined) {
  emit('update:modelValue', typeof value === 'string' ? value : '')
}

function onInputDebounced(value: string) {
  text.value = value
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => emit('update:modelValue', text.value), 500)
}

function onInputNow() {
  if (debounceTimer) clearTimeout(debounceTimer)
  emit('update:modelValue', text.value)
}

function clear() {
  if (debounceTimer) clearTimeout(debounceTimer)
  text.value = ''
  emit('update:modelValue', '')
  popVisible.value = false
}

onBeforeUnmount(() => {
  if (debounceTimer) clearTimeout(debounceTimer)
})
</script>

<style scoped>
.col-filter {
  display: inline-flex;
  align-items: center;
  margin-left: 4px;
}

.col-filter-btn {
  padding: 2px;
  height: auto;
  color: var(--text-3);
}

.col-filter-btn:hover {
  color: var(--brand);
}

.filter-icon-active {
  color: var(--brand);
}

.col-filter-active .col-filter-btn {
  color: var(--brand);
}

/* popover（teleported=false 时挂在表头单元格内） */
.col-filter-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.col-filter-actions {
  display: flex;
  justify-content: flex-end;
  min-height: 0;
}
</style>

<style>
/* popper 渲染在 body，scoped 打不到，用全局覆盖 */
.col-filter-popper .el-select,
.col-filter-popper .el-input {
  width: 100%;
}
</style>
