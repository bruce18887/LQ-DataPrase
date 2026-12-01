<template>
  <!-- QQ 图：45° 参考线 + 沿线样本点（正态时点落在线上，偏态时成弯）。
       EP 无该语义位；`TrendCharts` 与行操作「分析」同形，同屏会互读。
       挂载点：analysis 的 `QQPlotStatsTable.vue` 表头。
       几何取舍：初稿把 4 个点**画在线上**，线与点同宽（stroke 2、点 r1.5），1em 下点被线
       吞掉、整支读成一道斜杠。改成沿线的点带（与线垂直距离 1.4–2.1）后，小尺寸下
       仍读得出「样本点 vs 参考线」这层关系。 -->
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
    <circle cx="6.5" cy="14.5" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="9.5" cy="11.5" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="13" cy="9" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="16.5" cy="5.5" r="1.5" fill="currentColor" stroke="none" />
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
