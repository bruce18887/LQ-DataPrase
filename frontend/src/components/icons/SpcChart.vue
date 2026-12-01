<template>
  <!-- SPC 控制图：上下两条控制限 + 带内折线（越限点不画，静态图标不承载数据）。
       EP 的 `DataLine` 已被侧栏占用，`TrendCharts` 已被趋势图占用。
       挂载点：analysis 的 `spc/SpcTab.vue`「SPC 控制台」标题——该文件原本零图标位，
       这颗是**新开**，不是替换字形。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M3 5.5h18" />
    <path d="M3 18.5h18" />
    <path d="M3.5 11.5 7 14 10.5 8.5 14 12 17.5 9 20.5 11" />
  </svg>
</template>

<style scoped>
/* 尺寸吃字号（1em），与 Grip / TierMark 同一收法，不新写 px。 */
svg {
  width: 1em;
  height: 1em;
  vertical-align: -0.125em;
}
</style>
