/**
 * 头像裁剪的纯数学（T2，零 DOM）。
 *
 * 口径（与 `test/unit/avatarCrop.spec.ts` 同一份）：
 * - 视口是 `viewSize` 的正方形，`zoom = 1` 时按 **cover** 贴合 —— 短边铺满视口，
 *   长边溢出；不这么做就会出现「图比视口小、圆形头像四周留白」的观感 bug。
 * - `offsetX / offsetY` 是**图片在视口里的 CSS 平移量**（正 = 右 / 下），
 *   正好是 pointer 拖拽的增量方向；不是「视口左上角在源图里的坐标」。
 * - `sourceRect` 返回**源图像素**坐标里的正方形裁剪窗，永远落在图内。
 *
 * 为什么单独成文件：canvas 绘制与 pointer 事件难以在 node 环境断言，
 * 但「拖到头会不会露白边」「zoom=2 时窗口是不是正好一半」完全可以纸上算。
 * 组件只负责把 state 喂进来、把 output 画出去。
 */

export interface CropState {
  offsetX: number
  offsetY: number
  zoom: number
}

export interface SourceRect {
  /** 源图左上角 x（像素） */
  sx: number
  /** 源图左上角 y（像素） */
  sy: number
  /** 裁剪边长（源图像素）；成品缩放到 256×256 由调用方做 */
  size: number
}

export const MIN_ZOOM = 1
export const MAX_ZOOM = 3

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback
}

function clampRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min === 0 ? 0 : min
  const clamped = Math.min(max, Math.max(min, value))
  // 区间为 [-0, +0] 时 Math.max 会留下 -0：画到 canvas 无害，但 JSON/相等断言
  // 里 -0 ≠ +0，会让「偏移归零」的判据表现成随机红。统一归成正零。
  return clamped === 0 ? 0 : clamped
}

/** 把状态收进合法域：zoom ∈ [1, 3]，偏移不超过「溢出的那一半」。 */
export function clampState(
  state: CropState,
  imageW: number,
  imageH: number,
  viewSize: number,
): CropState {
  const zoom = clampRange(finiteOr(state.zoom, MIN_ZOOM), MIN_ZOOM, MAX_ZOOM)
  const shortSide = Math.min(imageW, imageH)
  // 显示像素 / 源像素（cover 基准 × 缩放）
  const scale = (viewSize / shortSide) * zoom
  const maxOffsetX = Math.max(0, (imageW * scale - viewSize) / 2)
  const maxOffsetY = Math.max(0, (imageH * scale - viewSize) / 2)
  return {
    offsetX: clampRange(finiteOr(state.offsetX, 0), -maxOffsetX, maxOffsetX),
    offsetY: clampRange(finiteOr(state.offsetY, 0), -maxOffsetY, maxOffsetY),
    zoom,
  }
}

/**
 * 视口对应的源图裁剪窗。内部先 `clampState`：调用方忘了收口也不会画出越界矩形。
 */
export function sourceRect(
  state: CropState,
  imageW: number,
  imageH: number,
  viewSize: number,
): SourceRect {
  const safe = clampState(state, imageW, imageH, viewSize)
  const shortSide = Math.min(imageW, imageH)
  const size = shortSide / safe.zoom
  const scale = (viewSize / shortSide) * safe.zoom
  const sx = imageW / 2 - safe.offsetX / scale - size / 2
  const sy = imageH / 2 - safe.offsetY / scale - size / 2
  return {
    sx: clampRange(sx, 0, imageW - size),
    sy: clampRange(sy, 0, imageH - size),
    size,
  }
}
