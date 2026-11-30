<template>
  <!-- Cpk 表盘：半圆弧 + 阈值带（上下规格限两根刻度）+ 指针。
       EP 没有该语义位（`Odometer` 已被侧栏「仪表板」占用，`DataLine` 已被趋势图占用）。
       挂载点：settings 的 CPK 阈值页签与 CPK 相关区块（Task 2）。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M4 16a8 8 0 0 1 16 0" />
    <path d="M3 19h18" />
    <path d="M8.4 16v-2.6" />
    <path d="M15.6 16v-2.6" />
    <path d="m12 16 3.6-6.2" />
  </svg>
</template>

<style scoped>
svg {
  width: 1em;
  height: 1em;
  vertical-align: -0.125em;
}
</style>
