<template>
  <!-- 晶圆片：圆盘 + 底部平边（notch）+ 4 颗 die 采样点。
       EP 没有该语义位（`Coin` 读作硬币、`Grid` 读作表格、`Position` 读作定位）。
       挂载点：dashboard 的「各 Site 良率矩阵」折叠标题（列就是晶圆上的 Site）、
       analysis 晶圆图左栏「该片统计」卡头。
       画的是**片**而不是「站点位置」：Site 位置语义全站唯一分配仍是 `Position`。
       几何取舍：初稿画的是 2×2 网格 + 外框，1em 下与 `Grid`（表格）同读；
       再试的「盘 + 底部平边线」在 1em 下读成托盘（盘下多一条杠）。
       定稿只留四颗实心 die 点：小尺寸下是「盘上有料」，与 Grid / Coin 都不同读。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9" />
    <circle cx="9" cy="9" r="1.35" fill="currentColor" stroke="none" />
    <circle cx="15" cy="9" r="1.35" fill="currentColor" stroke="none" />
    <circle cx="9" cy="15" r="1.35" fill="currentColor" stroke="none" />
    <circle cx="15" cy="15" r="1.35" fill="currentColor" stroke="none" />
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
