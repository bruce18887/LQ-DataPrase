<template>
  <!-- 3D 站点柱阵：等轴立方体（三条可见棱 + 顶面分割），三个面暗示「柱阵」的空间感。
       EP 的 `Iphone` 读作手机（原分析的错误映射），`Position` 读作定位。
       挂载点：analysis 的 `SiteStatsTable.vue` 表头——那张表就是 3D 站点柱阵的配套统计表。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3 21 7.5v9L12 21 3 16.5v-9z" />
    <path d="M3 7.5 12 12l9-4.5" />
    <path d="M12 12v9" />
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
