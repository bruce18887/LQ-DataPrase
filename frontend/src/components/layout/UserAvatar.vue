<template>
  <span
    class="user-avatar"
    :style="rootStyle"
    :title="name || undefined"
    :aria-hidden="decorative ? 'true' : undefined"
  >
    <img
      v-if="hasImage"
      class="user-avatar__img"
      :src="src ?? ''"
      :alt="decorative ? '' : `${name || '用户'}的头像`"
    />
    <span v-else class="user-avatar__initial" aria-hidden="true">{{ initial }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed, type CSSProperties } from 'vue'

/**
 * 头像显示的唯一实现：有图就圆形裁切显示，没图就用**用户名哈希**取一个稳定底色
 * 加首字母。哈希必须稳定 —— 同一个人在同一页面刷新前后不能换颜色，否则顶栏每次
 * 重挂载都像换了个人。
 *
 * 配色来自设计令牌的固定色阶（`--p-*`）而不是硬编码十六进制：两套主题下这些
 * 色阶不变、且都是深色，配 `--on-brand`（两档主题里都是白）保证首字母可读；
 * 圆形边框用语义 token `--border-2`，深/浅主题各自融入背景。
 */
const props = withDefaults(
  defineProps<{
    src?: string | null
    name?: string | null
    size?: number
    /** 纯装饰（如顶栏旁边已有用户名文字）：对读屏隐藏、img 的 alt 置空 */
    decorative?: boolean
  }>(),
  { src: null, name: '', size: 32, decorative: false },
)

/** 8 色板：全部取 700/800 档深色，白字都过 AA（浅色档配白字只有 2:1 量级）。 */
const AVATAR_PALETTE = [
  '--p-blue-700',
  '--p-teal-700',
  '--p-amber-800',
  '--p-red-700',
  '--p-sky-700',
  '--p-slate-700',
  '--p-teal-800',
  '--p-blue-800',
] as const

/** djb2：字符序敏感、非负数、无依赖 —— 只为「同名同色、异名大概率异色」。 */
function hashName(value: string): number {
  let hash = 5381
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) >>> 0
  }
  return hash
}

const hasImage = computed(() => Boolean(props.src))

const initial = computed(() => {
  const trimmed = (props.name ?? '').trim()
  // Array.from 按码点切：emoji/生僻字不会被劈成半个代理对。
  return trimmed ? (Array.from(trimmed)[0] ?? '?').toUpperCase() : '?'
})

const rootStyle = computed<CSSProperties>(() => {
  const token = AVATAR_PALETTE[hashName(props.name ?? '') % AVATAR_PALETTE.length]
  return {
    '--avatar-size': `${props.size}px`,
    '--avatar-bg': `var(${token})`,
  } as CSSProperties
})
</script>

<style scoped>
.user-avatar {
  box-sizing: border-box;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--avatar-size, 32px);
  height: var(--avatar-size, 32px);
  border-radius: 50%;
  border: 1px solid var(--border-2);
  background: var(--avatar-bg, var(--brand));
  color: var(--on-brand);
  overflow: hidden;
}

.user-avatar__img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.user-avatar__initial {
  font-size: calc(var(--avatar-size, 32px) * 0.44);
  font-weight: 600;
  line-height: 1;
  user-select: none;
}
</style>
