<template>
  <!-- 预设（书签绶带）：EP 无 bookmark；`Star` 已被「行高亮」占用，`CollectionTag` 读作标签。
       D 档按钮：图标与「存为预设」文字并存，文字不许删。
       挂载点：sftp 搜索条件的「存为预设」按钮。 -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M6.5 3.5h11v17l-5.5-4-5.5 4z" />
  </svg>
</template>

<style scoped>
/* 尺寸走 1em；按钮内间距由 EP 的 `.el-button [class*=el-icon]+span` 提供。 */
svg {
  width: 1em;
  height: 1em;
  vertical-align: -0.125em;
}
</style>
