<template>
  <!-- 晶圆片：圆盘 + 底部平边（notch）+ 2×2 die 网格。
       EP 没有该语义位（`Coin` 读作硬币、`Grid` 读作表格、`Position` 读作定位）。
       挂载点：dashboard 的「各 Site 良率矩阵」折叠标题（列就是晶圆上的 Site）、
       analysis 晶圆图左栏「该片统计」卡头。
       画的是**片**而不是「站点位置」：Site 位置语义全站唯一分配仍是 `Position`。 -->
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
    <path d="M8.6 20.55h6.8" />
    <path d="M7.6 7.6h8.8v8.8H7.6z" />
    <path d="M12 7.6v8.8" />
    <path d="M7.6 12h8.8" />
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
