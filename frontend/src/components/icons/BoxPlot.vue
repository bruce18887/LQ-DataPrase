<template>
  <!-- 箱线图：须端 + 须帽 + 箱体 + 中位线。
       EP 的 `Histogram` 是柱状（已被直方图占用），同屏挂在「箱线图统计」卡头时
       两支完全同形，读的人分不出哪张是箱线。
       挂载点：analysis 的 `distribution/BoxPlotStatsTable.vue` 表头。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M3 12h3" />
    <path d="M18 12h3" />
    <path d="M3 9.5v5" />
    <path d="M21 9.5v5" />
    <rect x="6" y="7" width="12" height="10" rx="1" />
    <path d="M9.5 7v10" />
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
