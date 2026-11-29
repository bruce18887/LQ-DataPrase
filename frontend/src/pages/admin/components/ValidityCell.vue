<script setup lang="ts">
/**
 * 管理员用户管理表的「有效期」单元格（spec 2026-11-28 §3.5）。
 *
 * 纯展示：读数一律取后端 `days_remaining`，本组件**不判过期**——
 * 「今天到期(0)」与「已过期(0)」在后端被夹到同一个 0（lifecycle.days_remaining），
 * 是否拦截由认证门的 `account_gate_reason` 决定，UI 自己再算一套只会分叉。
 * 紧迫度阈值（≤7 红、≤30 橙）的唯一判据在 `../validityTone.ts`（T2 用例钉住），
 * 本组件只消费它的结果，别在这里再写一份比较。
 */
import { computed } from 'vue'
import { validityTone } from '../validityTone'

const props = defineProps<{
  /** null = 不限（管理员或运维显式建的不限期账号） */
  validUntil: string | null
  /** 后端算好的剩余天数；validUntil 为 null 时恒为 null */
  daysRemaining: number | null
}>()

const tone = computed(() => validityTone(props.daysRemaining))

const label = computed(() => {
  if (!props.validUntil) return '不限'
  return `剩余 ${props.daysRemaining ?? 0} 天`
})

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

const tooltip = computed(() => {
  if (!props.validUntil) return '该账号没有有效期限制'
  const d = new Date(props.validUntil)
  return `有效期至 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
})
</script>

<template>
  <el-tooltip :content="tooltip" placement="top">
    <span
      class="validity-cell"
      :class="`validity-cell--${tone}`"
      data-testid="validity-cell"
    >
      {{ label }}
    </span>
  </el-tooltip>
</template>

<style scoped>
/* tone 取 validityTone 的四个值：'none'（不限）与 'normal' 都落在基类上，
   没有单独规则 —— 不限不是紧迫，不需要颜色。 */
.validity-cell {
  color: var(--text-2);
  white-space: nowrap;
}

.validity-cell--warn {
  color: var(--warn);
  font-weight: 600;
}

.validity-cell--danger {
  color: var(--error);
  font-weight: 600;
}
</style>
