<template>
  <!-- 图表「还原」这一态的对角双箭头（左上 + 右下，即 U+2921 ⤡）——`ExpandGlyph.vue` 的镜像。
       （出处码位：`⤡` 是 U+2921 NORTH WEST AND SOUTH EAST ARROW；U+2923 是 `⤣`，别写串。）
       2026-09-06 已定稿「字形不动」，这里只把载体从字体字符换成同形状 SVG：
       ⤡ 不在 `e2e/global/fonts.spec.ts:24` 声明的字体栈里（没有 Segoe UI Symbol）。
       两支必须成对读：同一只按钮翻面时，看到的是同一条对角线换了方向，不是两颗不同的图标。
       不与 `FullScreen` / `Aim` 混用——它们表达的是「全屏」与「定位」。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M5.5 5.5 18.5 18.5" />
    <polyline points="10.5 5.5 5.5 5.5 5.5 10.5" />
    <polyline points="13.5 18.5 18.5 18.5 18.5 13.5" />
  </svg>
</template>

<style scoped>
/* 与 ExpandGlyph 逐字同形的尺寸收法（1em，不新写 px），两支不许各走一套。 */
svg {
  width: 1em;
  height: 1em;
  vertical-align: -0.125em;
}
</style>
