<template>
  <!-- 散点：一对坐标轴 + 沿上升趋势的样本点。
       EP 无散点语义位（`TrendCharts` 已被行操作「分析」占用，`Histogram` 是柱状）。
       挂载点：data 的「文件相关性对比」卡头——相关性是两变量逐点对齐，
       文件夹形状只对上一半语义（「文件」对，「相关性」没画）。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M4 4v16h16" />
    <circle cx="8.5" cy="15" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="11.5" cy="11.5" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="14.5" cy="13" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="17" cy="8.5" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="19" cy="6.5" r="1.4" fill="currentColor" stroke="none" />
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
