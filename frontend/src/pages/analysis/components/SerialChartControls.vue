<template>
  <div
    v-if="showSerialColSelector"
    class="serial-col-selector"
  >
    <span class="serial-col-selector__label">序列列</span>
    <el-select
      :model-value="activeSerialCol"
      size="small"
      class="serial-col-selector__select"
      @update:model-value="(v: string) => emit('update:serialCol', v)"
    >
      <el-option
        v-for="c in serialCandidates"
        :key="c"
        :label="c"
        :value="c"
      />
    </el-select>
  </div>
  <ChartSettingsPopover
    popper-class="dp-serial-settings-popper"
    testid="serial-settings-btn"
    title="序列分布设置"
  >
    <SerialSettingsForm
      :can-split="canSplit"
      :split-by-site="splitBySite"
      :jitter="jitter"
      :eff-size="effSize"
      :size-auto-hint="sizeAutoHint"
      :eff-opacity-pct="effOpacityPct"
      :opacity-auto-hint="opacityAutoHint"
      @update:split-by-site="(v: boolean) => emit('update:splitBySite', v)"
      @update:jitter="(v: boolean) => emit('update:jitter', v)"
      @update:point-size="(v: number) => emit('update:pointSize', v)"
      @update:opacity-pct="(v: number) => emit('update:opacityPct', v)"
    />
  </ChartSettingsPopover>
</template>

<script setup lang="ts">
import ChartSettingsPopover from './ChartSettingsPopover.vue'
import SerialSettingsForm from './SerialSettingsForm.vue'

defineProps<{
  showSerialColSelector: boolean
  activeSerialCol: string
  serialCandidates: readonly string[]
  canSplit: boolean
  splitBySite: boolean
  jitter: boolean
  effSize: number
  sizeAutoHint: string
  effOpacityPct: number
  opacityAutoHint: string
}>()

const emit = defineEmits<{
  'update:serialCol': [value: string]
  'update:splitBySite': [value: boolean]
  'update:jitter': [value: boolean]
  'update:pointSize': [value: number]
  'update:opacityPct': [value: number]
}>()
</script>

<style scoped>
/* 面板头的序列列选择器：与齿轮同排，二者不加布局包装。
   原在 SerialChart 图体内独占一行（24+8=32px），2026-10-17 上提到 .chart-h__controls。
   宽度从 200 收到 150 让位给齿轮；面板头挤不下时先缩 .chart-h__title（它有
   overflow:hidden + ellipsis，自动最小尺寸=0），控件与被裁的按钮顺序不受影响。 */
.serial-col-selector {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.serial-col-selector__label {
  font-size: var(--p-fs-dense);
  color: var(--el-text-color-secondary);
  white-space: nowrap;
}
.serial-col-selector__select {
  width: 150px;
  max-width: 100%;
}
</style>
