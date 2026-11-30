<template>
  <!-- CPK / 良率档位标记。替代 `✓ ● ◆ ▲ ▼` 五个文本字符：它们分属
       U+2713 / U+25CF / U+25C6 / U+25B2 / U+25BC，既不在声明字体栈里，
       也全部落在 Task 10 零 emoji 闸要禁的 range 内。
       EP 没有「纯圆点 / 菱形」这一档语义位（`MoreFilled` 会被读成「更多」）。
       三处共用出口：CpkBadge、YieldBadge、dashboard 的 CPK 档位图例（render 函数里 h 出来）。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <circle v-if="shape === 'circle'" cx="12" cy="12" r="4" fill="currentColor" stroke="none" />
    <path
      v-else-if="shape === 'diamond'"
      d="M12 6.2 17.8 12 12 17.8 6.2 12Z"
      fill="currentColor"
      stroke="none"
    />
    <path
      v-else-if="shape === 'tri-up'"
      d="M12 6.6 17.8 16.6H6.2Z"
      fill="currentColor"
      stroke="none"
    />
    <path
      v-else-if="shape === 'tri-down'"
      d="M12 17.4 6.2 7.4h11.6Z"
      fill="currentColor"
      stroke="none"
    />
    <path v-else d="m7 12.6 3.3 3.3L17 9.2" />
  </svg>
</template>

<script setup lang="ts">
/**
 * 档位标记（形状即等级，与语义色配对做双编码；night 下 --brand 与 --warn 同为金黄，
 * 全靠这里的形状把 B/C 分开）。
 *
 * `shape` 是普通 prop，所以既能 `<TierMark shape="diamond" />`，
 * 也能在渲染函数里 `h(TierMark, { shape: 'diamond' })`。
 * 三个消费方（CpkBadge / YieldBadge / dashboard 的 CPK 档位图例）共用这里导出的
 * `TierShape`——union 抄第二遍就多一处会漂的事实。
 *
 * @example
 * <TierMark shape="check" />
 */
/** 档位形状：check / circle / diamond / tri-up / tri-down（形状即等级，与语义色配对做双编码） */
export type TierShape = 'circle' | 'diamond' | 'tri-up' | 'tri-down' | 'check'

interface Props {
  shape: TierShape
}

defineProps<Props>()
</script>

<style scoped>
svg {
  width: 1em;
  height: 1em;
  vertical-align: -0.125em;
}
</style>
