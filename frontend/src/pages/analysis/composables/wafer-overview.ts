/**
 * 晶圆图全局缩略图的纯几何函数（T2 承载，无 DOM 无网络）。
 *
 * 缩略图与主图共用同一个 `dataZoom` 百分比口径：视窗 `0–100` 对应主图两轴的
 * 数据范围。主图 y 轴向上为正，而缩略图 grid 的像素 y 轴向下为正，因此矩形换算
 * 必须反相（`top = grid.top + height * (100 - yEnd) / 100`）——这是本文件唯一
 * 反直觉的一步，T2 用「窗口靠上/靠下」两条用例钉住方向。
 *
 * 点击/拖动这两个入口的屏幕像素换算也收在这里（`pixelToAxisPct` /
 * `dragDeltaPct`），组件只做「取本地坐标 → 调纯函数 → emit」，不再自己乘除——
 * 符号错一次就是拖框逆指针跳，T2 用「下拖 → 框下移、yStart 减小」的反相闭环钉住。
 *
 * 各函数的共同夹紧口径：任一轴先按 0–100 夹紧两端（两端都夹到 [0,100]
 * 后跨度天然 ≤100，跨度 >100 的退化输入因此钳到 100），跨度在平移/居中时
 * 保持不变。
 */

import type { WaferZoomWindow } from './wafer-option'

/** 缩略图 grid 在像素坐标里的矩形（ECharts grid 的 left/top/width/height） */
export interface MiniGrid {
  left: number
  top: number
  width: number
  height: number
}

/** 视窗框在缩略图里的像素矩形（graphic rect 的 shape） */
export interface MiniRect {
  left: number
  top: number
  width: number
  height: number
}

function clamp100(v: number): number {
  return Math.min(100, Math.max(0, v))
}

/** 单轴夹紧：两端各夹到 0–100，逆序输入先排序（跨度 >100 由此钳到 100）。 */
function clampAxis(start: number, end: number): { start: number; end: number } {
  const a = clamp100(start)
  const b = clamp100(end)
  return a <= b ? { start: a, end: b } : { start: b, end: a }
}

function normalizeWindow(win: WaferZoomWindow): WaferZoomWindow {
  const x = clampAxis(win.xStart, win.xEnd)
  const y = clampAxis(win.yStart, win.yEnd)
  return { xStart: x.start, xEnd: x.end, yStart: y.start, yEnd: y.end }
}

/** 单轴整体平移：span 保持不变，超出 0–100 时夹紧。 */
function translateAxis(start: number, end: number, delta: number): { start: number; end: number } {
  const span = end - start
  const s = Math.min(100 - span, Math.max(0, start + delta))
  return { start: s, end: s + span }
}

/**
 * 百分比窗口 → 缩略图 grid 内的像素矩形。
 * y 轴反相：窗口的 `yEnd` 是轴上的高位，对应屏幕上的上边缘。
 */
export function rectFromWindow(win: WaferZoomWindow, grid: MiniGrid): MiniRect {
  const n = normalizeWindow(win)
  return {
    left: grid.left + (grid.width * n.xStart) / 100,
    top: grid.top + (grid.height * (100 - n.yEnd)) / 100,
    width: (grid.width * (n.xEnd - n.xStart)) / 100,
    height: (grid.height * (n.yEnd - n.yStart)) / 100,
  }
}

/**
 * 拖动：把像素位移换算出的百分比位移 `dxPct/dyPct` 应用到窗口上。
 * 跨度不变，任一边越界时整体夹紧（不会压扁窗口）。
 */
export function windowFromDrag(win: WaferZoomWindow, dxPct: number, dyPct: number): WaferZoomWindow {
  const n = normalizeWindow(win)
  const x = translateAxis(n.xStart, n.xEnd, dxPct)
  const y = translateAxis(n.yStart, n.yEnd, dyPct)
  return { xStart: x.start, xEnd: x.end, yStart: y.start, yEnd: y.end }
}

/**
 * 点击定位：以 `(xPct, yPct)` 为窗口中心，跨度不变，0–100 夹紧。
 * 缩略图把屏幕 y 换算成轴百分比后传进来（点击点即新中心）。
 */
export function centerWindowOn(xPct: number, yPct: number, win: WaferZoomWindow): WaferZoomWindow {
  const n = normalizeWindow(win)
  const spanX = n.xEnd - n.xStart
  const spanY = n.yEnd - n.yStart
  const xStart = Math.min(100 - spanX, Math.max(0, xPct - spanX / 2))
  const yStart = Math.min(100 - spanY, Math.max(0, yPct - spanY / 2))
  return {
    xStart,
    xEnd: xStart + spanX,
    yStart,
    yEnd: yStart + spanY,
  }
}

/**
 * 点击点（相对图表容器的像素坐标）→ 轴百分比，两端 0–100 夹紧。
 * y 轴反相：屏幕最上（`py = grid.top`）是轴最高位 100，最下是 0。
 * `grid.width/height` 由调用方保证非零（组件里按 `max(1, …)` 兜底）。
 */
export function pixelToAxisPct(
  px: number, py: number, grid: MiniGrid,
): { xPct: number; yPct: number } {
  return {
    xPct: clamp100(((px - grid.left) / grid.width) * 100),
    yPct: clamp100(100 - ((py - grid.top) / grid.height) * 100),
  }
}

/**
 * 拖动位移（像素，屏幕 y 向下为正）→ 窗口百分比位移。
 * y 取负：与 `rectFromWindow` 同一反相口径，保证视窗框**跟随指针**——
 * 向下拖（dy>0）得到负 dyPct，`windowFromDrag` 里 yStart/yEnd 随之减小，
 * 换算回像素即整体下移 dy。位移本身不夹紧（越界由 `windowFromDrag` 整体夹）。
 */
export function dragDeltaPct(
  dx: number, dy: number, grid: MiniGrid,
): { dxPct: number; dyPct: number } {
  return {
    dxPct: (dx / grid.width) * 100,
    dyPct: -(dy / grid.height) * 100,
  }
}
