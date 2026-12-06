import type { Locator } from '@playwright/test'

/**
 * 等元素盒模型**连续 samples 次采样一致**再返回。
 *
 * 只用于「异步凑齐」的布局测量：顶部带这类区域里质量条、行数提示、loading 遮罩各自落地，
 * 早一拍量到的 y/height 会差 1px（view-data 的顶部带用例实测同一代码 412 / 413 / 414 都出过，
 * 连跑 5 次有 2 次红）。稳定采样只决定**何时量**，判据仍由调用方按自己的常量断言 ——
 * 这不是放宽容差，别拿它去掩盖真实位移。
 */
export async function settledBoundingBox(
  locator: Locator,
  { samples = 3, intervalMs = 120, timeoutMs = 5_000 }: { samples?: number; intervalMs?: number; timeoutMs?: number } = {},
) {
  const deadline = Date.now() + timeoutMs
  let previous = ''
  let streak = 0
  let box = await locator.boundingBox()
  while (Date.now() < deadline) {
    box = await locator.boundingBox()
    const key = box ? [box.x, box.y, box.width, box.height].map(Math.round).join(',') : 'null'
    streak = key === previous ? streak + 1 : 1
    previous = key
    if (box && streak >= samples) return box
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  return box
}
