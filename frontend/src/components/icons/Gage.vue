<template>
  <!-- Gage（量具）：两侧卡爪 + 中间测量线。量测/校准语义。
       EP 的 `Odometer` 已被侧栏「仪表板」占用（表盘形状也不表达「卡尺夹住工件」），
       `Histogram` 是柱状（同页已有三处柱状语义）。
       挂载点：data 的 `GageSummary.vue` 页签标题图标。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M3.5 6v12h4.5" />
    <path d="M20.5 6v12H16" />
    <path d="M9 12h6" />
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
