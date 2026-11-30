<template>
  <!-- 拖拽握柄（2 列 × 3 行共 6 点）。替代布莱尔字符 `⠿`：它落在
       e2e/global/fonts.spec.ts:24 声明的字体栈之外，是全站最高的豆腐风险位。
       EP 的 `Grid` 会被读成表格、`Rank` 是四向箭头，都不表达「按住这里拖」。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <circle cx="9" cy="6" r="1.7" fill="currentColor" stroke="none" />
    <circle cx="15" cy="6" r="1.7" fill="currentColor" stroke="none" />
    <circle cx="9" cy="12" r="1.7" fill="currentColor" stroke="none" />
    <circle cx="15" cy="12" r="1.7" fill="currentColor" stroke="none" />
    <circle cx="9" cy="18" r="1.7" fill="currentColor" stroke="none" />
    <circle cx="15" cy="18" r="1.7" fill="currentColor" stroke="none" />
  </svg>
</template>

<style scoped>
/* 尺寸吃字号（1em），与 weight 那套 `.weight-action svg` 的收法同构，不新写 px。
   -0.125em 是行内图标的基线补偿，落点与原先的文本字符一致。 */
svg {
  width: 1em;
  height: 1em;
  vertical-align: -0.125em;
}
</style>
