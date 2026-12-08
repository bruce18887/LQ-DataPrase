import { describe, expect, it } from 'vitest'

import type { WaferZoomWindow } from '../../src/pages/analysis/composables/wafer-option'
import {
  centerWindowOn,
  dragDeltaPct,
  pixelToAxisPct,
  rectFromWindow,
  windowFromDrag,
} from '../../src/pages/analysis/composables/wafer-overview'

const GRID = { left: 10, top: 20, width: 200, height: 100 }

function win(xStart: number, xEnd: number, yStart: number, yEnd: number): WaferZoomWindow {
  return { xStart, xEnd, yStart, yEnd }
}

describe('rectFromWindow：百分比窗口 → 缩略图 grid 内像素矩形', () => {
  it('满窗铺满整张 grid', () => {
    expect(rectFromWindow(win(0, 100, 0, 100), GRID))
      .toEqual({ left: 10, top: 20, width: 200, height: 100 })
  })

  it('y 轴反相：窗口靠上（y 60–100）落在 grid 上半部', () => {
    // top = grid.top + height * (100 - yEnd) / 100 = 20 + 100 * 0 = 20
    const r = rectFromWindow(win(0, 100, 60, 100), GRID)
    expect(r.top).toBe(20)
    expect(r.height).toBe(40)
  })

  it('y 轴反相：窗口靠下（y 0–40）落在 grid 下半部', () => {
    // top = 20 + 100 * (100 - 40) / 100 = 80
    const r = rectFromWindow(win(0, 100, 0, 40), GRID)
    expect(r.top).toBe(80)
    expect(r.height).toBe(40)
  })

  it('50%–60% 窗口：位置与尺寸都按比例换算', () => {
    const r = rectFromWindow(win(50, 60, 50, 60), GRID)
    expect(r).toEqual({
      left: 110, // 10 + 200 * 0.5
      top: 60, // 20 + 100 * (100 - 60) / 100
      width: 20, // 200 * 0.1
      height: 10, // 100 * 0.1
    })
  })

  it('跨度 > 100 的退化输入钳到 100（等于整张 grid）', () => {
    expect(rectFromWindow(win(-20, 120, -50, 150), GRID))
      .toEqual({ left: 10, top: 20, width: 200, height: 100 })
  })

  it('越界端点在 rect 上同样夹紧（不会画出 grid 之外）', () => {
    const r = rectFromWindow(win(-10, 50, 0, 30), GRID)
    expect(r.left).toBe(10)
    expect(r.width).toBe(100) // 只覆盖 0–50%
    expect(r.top).toBe(90) // 20 + 100 * 0.7
    expect(r.height).toBe(30)
  })
})

describe('windowFromDrag：保持跨度整体平移，越界夹紧', () => {
  it('普通平移：跨度不变，四边同加位移', () => {
    expect(windowFromDrag(win(40, 60, 40, 60), 10, -5))
      .toEqual(win(50, 70, 35, 55))
  })

  it('左边界夹紧：xStart 到 0 后不再左移', () => {
    expect(windowFromDrag(win(40, 60, 40, 60), -100, 0))
      .toEqual(win(0, 20, 40, 60))
  })

  it('右边界夹紧：xEnd 到 100 后不再右移', () => {
    expect(windowFromDrag(win(40, 60, 40, 60), 100, 0))
      .toEqual(win(80, 100, 40, 60))
  })

  it('下边界夹紧（y 向）：yStart 夹到 0', () => {
    expect(windowFromDrag(win(40, 60, 40, 60), 0, -100))
      .toEqual(win(40, 60, 0, 20))
  })

  it('上边界夹紧（y 向）：yEnd 夹到 100', () => {
    expect(windowFromDrag(win(40, 60, 40, 60), 0, 100))
      .toEqual(win(40, 60, 80, 100))
  })

  it('满窗拖动无位移（没有可平移空间）', () => {
    expect(windowFromDrag(win(0, 100, 0, 100), 30, -30))
      .toEqual(win(0, 100, 0, 100))
  })

  it('跨度 > 100 的退化输入先钳到 100 再夹紧', () => {
    expect(windowFromDrag(win(-20, 120, 0, 100), 10, 0))
      .toEqual(win(0, 100, 0, 100))
  })
})

describe('centerWindowOn：以点击点为中心，跨度不变，0–100 夹紧', () => {
  it('窗口内居中：点击点在窗口中心', () => {
    expect(centerWindowOn(50, 50, win(40, 60, 40, 60)))
      .toEqual(win(40, 60, 40, 60))
  })

  it('点击靠右：窗口右移，跨度不变', () => {
    expect(centerWindowOn(80, 50, win(40, 60, 40, 60)))
      .toEqual(win(70, 90, 40, 60))
  })

  it('右边界夹紧：中心点不会把窗口推出 100', () => {
    expect(centerWindowOn(100, 50, win(40, 60, 40, 60)))
      .toEqual(win(80, 100, 40, 60))
  })

  it('左边界夹紧：中心点不会把窗口推出 0', () => {
    expect(centerWindowOn(0, 0, win(40, 60, 40, 60)))
      .toEqual(win(0, 20, 0, 20))
  })

  it('上边界夹紧（y 向）', () => {
    expect(centerWindowOn(50, 100, win(40, 60, 40, 60)))
      .toEqual(win(40, 60, 80, 100))
  })

  it('满窗点哪都不动', () => {
    expect(centerWindowOn(20, 20, win(0, 100, 0, 100)))
      .toEqual(win(0, 100, 0, 100))
  })

  it('跨度 > 100 的退化输入钳到 100 后无需再动', () => {
    expect(centerWindowOn(50, 50, win(-20, 120, -30, 110)))
      .toEqual(win(0, 100, 0, 100))
  })
})

describe('pixelToAxisPct：点击像素 → 轴百分比（y 轴反相，0–100 夹紧）', () => {
  it('grid 左上角 → (0, 100)：屏幕最上 = 轴最高位', () => {
    expect(pixelToAxisPct(GRID.left, GRID.top, GRID))
      .toEqual({ xPct: 0, yPct: 100 })
  })

  it('grid 右上角 (left+width, top) → (100, 100)', () => {
    expect(pixelToAxisPct(GRID.left + GRID.width, GRID.top, GRID))
      .toEqual({ xPct: 100, yPct: 100 })
  })

  it('grid 左下角 (left, top+height) → yPct = 0', () => {
    expect(pixelToAxisPct(GRID.left, GRID.top + GRID.height, GRID))
      .toEqual({ xPct: 0, yPct: 0 })
  })

  it('grid 中心 → (50, 50)', () => {
    expect(pixelToAxisPct(GRID.left + GRID.width / 2, GRID.top + GRID.height / 2, GRID))
      .toEqual({ xPct: 50, yPct: 50 })
  })

  it('grid 外的点夹紧到 0–100（不会把窗口中心带出轴范围）', () => {
    expect(pixelToAxisPct(-500, 9999, GRID)).toEqual({ xPct: 0, yPct: 0 })
    expect(pixelToAxisPct(9999, -500, GRID)).toEqual({ xPct: 100, yPct: 100 })
  })

  it('与 centerWindowOn 串起来：点右上角 → 窗口贴右上角', () => {
    const p = pixelToAxisPct(GRID.left + GRID.width, GRID.top, GRID)
    expect(centerWindowOn(p.xPct, p.yPct, win(40, 60, 40, 60)))
      .toEqual(win(80, 100, 80, 100))
  })
})

describe('dragDeltaPct：屏幕位移 → 轴百分比位移（方向与 y 轴反相同口径）', () => {
  it('水平位移按 grid 宽换算，纯水平拖动不动 y', () => {
    const d = dragDeltaPct(20, 0, GRID)
    expect(d.dxPct).toBe(10)
    // dy = 0 取负会得到 IEEE 的 -0，语义上是「没有位移」；用 toBeCloseTo 而非 toEqual 钉
    expect(d.dyPct).toBeCloseTo(0)
  })

  it('像素位移在更宽的 grid 上换算出的百分比更小', () => {
    expect(dragDeltaPct(20, 0, { ...GRID, width: 400 }).dxPct).toBe(5)
  })

  it('向下拖动（dy>0）→ dyPct 为负，yStart/yEnd 随框一起减小', () => {
    // 框跟随指针下移：rectFromWindow 的 top 随 (100-yEnd) 增大 ⇒ yEnd/yStart 必须减小。
    // 若符号反过来（向下拖 yStart 增大），框会逆着指针往上跳——由 rectFromWindow 的反相钉死。
    const d = dragDeltaPct(0, 25, GRID) // height 100 ⇒ dyPct = -25
    expect(d.dyPct).toBe(-25)
    const next = windowFromDrag(win(40, 60, 40, 60), d.dxPct, d.dyPct)
    expect(next.yStart).toBe(15)
    expect(next.yEnd).toBe(35)
  })

  it('向上拖动（dy<0）→ yStart 增大，与向下拖动符号相反', () => {
    const d = dragDeltaPct(0, -25, GRID)
    expect(d.dyPct).toBe(25)
    expect(windowFromDrag(win(40, 60, 40, 60), d.dxPct, d.dyPct).yStart).toBe(65)
  })

  it('闭环：拖动 10px 后按新窗口重算的 rect 恰好整体下移 10px', () => {
    const start = win(40, 60, 40, 60)
    const before = rectFromWindow(start, GRID)
    const d = dragDeltaPct(0, 10, GRID)
    const after = rectFromWindow(windowFromDrag(start, d.dxPct, d.dyPct), GRID)
    expect(after.top - before.top).toBe(10)
    expect(after.left).toBe(before.left)
    expect(after.height).toBe(before.height)
  })
})
