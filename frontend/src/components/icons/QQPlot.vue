<template>
  <!-- QQ 图：45° 参考线 + 沿线的样本点（正态时点落在线上，偏态时成弯）。
       EP 无该语义位；`TrendCharts` 与行操作「分析」同形，同屏会互读。
       挂载点：analysis 的 `QQPlotStatsTable.vue` 表头。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M4.5 19.5 19.5 4.5" />
    <circle cx="7" cy="16" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="10" cy="13.5" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="13.5" cy="10.5" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="17" cy="7.5" r="1.3" fill="currentColor" stroke="none" />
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
