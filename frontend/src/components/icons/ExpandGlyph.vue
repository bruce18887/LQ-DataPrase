<template>
  <!-- 图表「最大化」这一态的对角双箭头（右上 + 左下，即 U+2922 ⤢）。
       2026-09-06 已定稿「字形不动」，这里只把载体从字体字符换成同形状 SVG：
       ⤢ 不在 `e2e/global/fonts.spec.ts:24` 声明的字体栈里（没有 Segoe UI Symbol），
       今天能显示全靠字体回退，换台机器就是豆腐方块。
       EP 没有对角双箭头（`FullScreen` 是四角括号、`ScaleToOriginal` 带外框），故自制。
       与 `CollapseGlyph.vue` 是同一支控制的两个姿态：这支朝右上 / 左下，那支是它的镜像。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M5.5 18.5 18.5 5.5" />
    <polyline points="11.5 5.5 18.5 5.5 18.5 12.5" />
    <polyline points="12.5 18.5 5.5 18.5 5.5 11.5" />
  </svg>
</template>

<style scoped>
/* 尺寸吃字号（1em），与 Grip / TierMark 同一收法，不新写 px：
   ChartPanel 的 `.chart-h__btn` 与 SPC 的 `.spc-chart-frame__max` 各自有字号出口，
   改造前后那颗字形占位一致。 */
svg {
  width: 1em;
  height: 1em;
  vertical-align: -0.125em;
}
</style>
