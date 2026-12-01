<template>
  <!-- QQ 图：45° 参考线 + 四颗样本点分列线两侧（右上 2 / 左下 2）。
       几何判据：点半径 1.5 + 线半宽 1 ⇒ 垂直距离必须 **大于 2.5** 才不被线吞掉。
       初稿四点在线上、上一版压在 1.41–2.12 的窄带里，1em 下全都贴着线，整支读成一道
       带齿的斜杠；本版四点垂直距离 3.96 / 3.96 / 4.67 / 5.52，两侧交替、沿线铺开，
       1em 下才读成「样本点散在参考线周围」（偏态时离线，正态时贴线）。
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
    <circle cx="5.2" cy="12.2" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="11.2" cy="7.2" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="13.8" cy="15.8" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="19.4" cy="12.4" r="1.5" fill="currentColor" stroke="none" />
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
