import { describe, expect, it } from 'vitest'

import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampState,
  sourceRect,
} from '../../src/utils/avatarCrop'

/**
 * T2：头像裁剪的**纯数学**（不开浏览器、不碰 canvas）。
 *
 * 口径（与 `utils/avatarCrop.ts` 的 docstring 同一份）：
 * - 视口是 `viewSize` 的正方形；zoom=1 时按 **cover** 贴合（短边铺满视口）；
 * - `offsetX/offsetY` 是**图片在视口里的 CSS 平移量**（正 = 右/下），
 *   不是视口在图片里的坐标 —— 前者正好是 pointer 拖拽的增量方向；
 * - `sourceRect` 返回**源图像素**里的裁剪窗（正方形），永远落在图内。
 *
 * 期望值全部能手算，反推写在注释里：坏实现（用 contain 而不是 cover、
 * 把 offset 当源像素、漏掉 zoom 分母）都会让某条具体断言翻红。
 */

const VIEW = 320

describe('sourceRect：zoom=1 时居中 cover', () => {
  it('横图 512×256：取中间 256 宽的正方形', () => {
    // cover 缩放 = 320/256 = 1.25 ⇒ 短边 256 铺满视口；裁剪边长 = 256。
    // sx = (512-256)/2 = 128，sy = 0。
    expect(sourceRect({ offsetX: 0, offsetY: 0, zoom: 1 }, 512, 256, VIEW)).toEqual({
      sx: 128,
      sy: 0,
      size: 256,
    })
  })

  it('竖图 256×512：取中间 256 高的正方形', () => {
    expect(sourceRect({ offsetX: 0, offsetY: 0, zoom: 1 }, 256, 512, VIEW)).toEqual({
      sx: 0,
      sy: 128,
      size: 256,
    })
  })

  it('正方形图 64×64：放大填满，裁剪窗 = 原图全幅', () => {
    // cover 下小图会被放大（320/64），这不影响源矩形：size = 64，无余量可偏。
    expect(sourceRect({ offsetX: 0, offsetY: 0, zoom: 1 }, 64, 64, VIEW)).toEqual({
      sx: 0,
      sy: 0,
      size: 64,
    })
  })
})

describe('sourceRect：zoom=2 时尺寸减半且不越界', () => {
  it('横图 512×256：裁剪边长 128，起点居中偏移', () => {
    // size = 256/2 = 128；sx = 128 + (256-128)/2 = 192；sy = (256-128)/2 = 64。
    expect(sourceRect({ offsetX: 0, offsetY: 0, zoom: 2 }, 512, 256, VIEW)).toEqual({
      sx: 192,
      sy: 64,
      size: 128,
    })
  })

  it('拖到极限后 sourceRect 仍贴在图内（左/上、右/下两个边）', () => {
    // 视口显示宽度 = 512 × (320/256) × 2 = 1280 ⇒ 横向可平移 ±(1280-320)/2 = ±480。
    // 纵向 = 256 × 1.25 × 2 = 640 ⇒ ±160。
    const leftTop = clampState({ offsetX: 1e9, offsetY: 1e9, zoom: 2 }, 512, 256, VIEW)
    expect(leftTop).toEqual({ offsetX: 480, offsetY: 160, zoom: 2 })
    expect(sourceRect(leftTop, 512, 256, VIEW)).toEqual({ sx: 0, sy: 0, size: 128 })

    const rightBottom = clampState({ offsetX: -1e9, offsetY: -1e9, zoom: 2 }, 512, 256, VIEW)
    expect(rightBottom).toEqual({ offsetX: -480, offsetY: -160, zoom: 2 })
    expect(sourceRect(rightBottom, 512, 256, VIEW)).toEqual({
      sx: 384,
      sy: 128,
      size: 128,
    })
  })

  it('zoom=3 时再次收紧可平移量（非线性于偏移，而是显示尺寸变大）', () => {
    // 显示宽度 = 512 × 1.25 × 3 = 1920 ⇒ ±800；显示高度 = 256 × 3.75 = 960 ⇒ ±320。
    expect(clampState({ offsetX: 1e9, offsetY: 1e9, zoom: 3 }, 512, 256, VIEW)).toEqual({
      offsetX: 800,
      offsetY: 320,
      zoom: 3,
    })
  })
})

describe('clampState：偏移与缩放都在合法域内', () => {
  it('zoom=1 时短边方向没有平移余量，长边方向可平移', () => {
    // cover：短边 256 在视口里正好铺满 ⇒ 纵向 ±0；长边 512 显示为 640 ⇒ 横向 ±160。
    expect(clampState({ offsetX: 50, offsetY: -50, zoom: 1 }, 512, 256, VIEW)).toEqual({
      offsetX: 50,
      offsetY: 0,
      zoom: 1,
    })
    expect(clampState({ offsetX: 50, offsetY: 0, zoom: 1 }, 512, 256, VIEW).offsetX).toBe(50)
    expect(clampState({ offsetX: 1e9, offsetY: 0, zoom: 1 }, 512, 256, VIEW).offsetX).toBe(160)
  })

  it('zoom 被夹到 [1, 3]，非数字回落 1', () => {
    expect(clampState({ offsetX: 0, offsetY: 0, zoom: 0.2 }, 512, 256, VIEW).zoom).toBe(MIN_ZOOM)
    expect(clampState({ offsetX: 0, offsetY: 0, zoom: 99 }, 512, 256, VIEW).zoom).toBe(MAX_ZOOM)
    expect(clampState({ offsetX: 0, offsetY: 0, zoom: Number.NaN }, 512, 256, VIEW).zoom).toBe(
      MIN_ZOOM,
    )
    expect(MIN_ZOOM).toBe(1)
    expect(MAX_ZOOM).toBe(3)
  })

  it('非法偏移（NaN/Infinity）不产生 NaN 矩形', () => {
    const clamped = clampState(
      { offsetX: Number.NaN, offsetY: Number.POSITIVE_INFINITY, zoom: 2 },
      512,
      256,
      VIEW,
    )
    expect(Number.isFinite(clamped.offsetX)).toBe(true)
    expect(Number.isFinite(clamped.offsetY)).toBe(true)
    const rect = sourceRect(clamped, 512, 256, VIEW)
    expect(Number.isFinite(rect.sx)).toBe(true)
    expect(Number.isFinite(rect.sy)).toBe(true)
  })

  it('恒等式：任意合法 zoom 下裁剪窗都不出图（这条覆盖所有中间态）', () => {
    for (const zoom of [1, 1.3, 1.7, 2, 2.5, 3]) {
      for (const offsetX of [-1000, -137, 0, 88, 1000]) {
        for (const offsetY of [-1000, -42, 0, 61, 1000]) {
          const state = clampState({ offsetX, offsetY, zoom }, 512, 256, VIEW)
          const { sx, sy, size } = sourceRect(state, 512, 256, VIEW)
          expect(sx, `sx<0 at ${JSON.stringify(state)}`).toBeGreaterThanOrEqual(0)
          expect(sy, `sy<0 at ${JSON.stringify(state)}`).toBeGreaterThanOrEqual(0)
          expect(sx + size, `右越界 at ${JSON.stringify(state)}`).toBeLessThanOrEqual(512)
          expect(sy + size, `下越界 at ${JSON.stringify(state)}`).toBeLessThanOrEqual(256)
          expect(size).toBeCloseTo(256 / zoom, 6)
        }
      }
    }
  })
})
