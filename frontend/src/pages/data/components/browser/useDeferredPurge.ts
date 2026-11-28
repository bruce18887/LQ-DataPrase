import { onActivated, onDeactivated, onUnmounted } from 'vue'

/** 离开路由后宽限多久再交块缓存：快速来回切换不重拉，长时间停留仍按原预算释放。 */
export const NAV_PURGE_DELAY_MS = 60_000

/**
 * keep-alive 页面离开时的**延迟**清缓存。
 *
 * 原行为是 `onDeactivated` 立刻 `purgeInfiniteCache`：设置页 ↔ 查看数据来回切时，
 * 每份网格（最多 4 个标签）都要重拉一块（宽文件单块 1.2–2.7MB）并重建行。
 * 页内切标签仍由 `watch(active)` 立刻清 —— 那才是 v-show 隐藏实例的驻留风险来源。
 */
export function useDeferredPurgeOnDeactivate(
  purge: () => void,
  delayMs: number = NAV_PURGE_DELAY_MS,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  const cancel = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }
  onActivated(cancel)
  onDeactivated(() => {
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      purge()
    }, delayMs)
  })
  onUnmounted(cancel)
  return cancel
}
