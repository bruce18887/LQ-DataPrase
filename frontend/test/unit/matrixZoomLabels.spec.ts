import { describe, expect, it } from 'vitest'

import {
  MATRIX_LABEL_MAX,
  MATRIX_ZOOM_IDS,
  attachMatrixZoomLabelToggle,
  matrixVisibleCount,
  shouldShowMatrixLabels,
} from '../../src/pages/analysis/composables/matrix-zoom'
import { buildCorrelationMatrixOption } from '../../src/pages/analysis/composables/matrix-option'

const DATA = {
  params: ['A', 'B', 'C'],
  matrix: [[1, 0.8, -0.2], [0.8, 1, 0.1], [-0.2, 0.1, 1]],
  p_values: [[0, 0.0005, 0.4], [0.0005, 0, 0.5], [0.4, 0.5, 0]],
  method: 'pearson',
}

const THEME = { textColor: '#111', isDark: false }

describe('相关性矩阵缩放与自适应标签：option 形状', () => {
  it('挂两条 inside dataZoom（x/y 各一，无 slider），id 可被事件认领', () => {
    const option: any = buildCorrelationMatrixOption(DATA, THEME)
    expect(option.dataZoom).toHaveLength(2)
    expect(option.dataZoom[0]).toMatchObject({
      id: MATRIX_ZOOM_IDS.x, type: 'inside', xAxisIndex: 0,
    })
    expect(option.dataZoom[1]).toMatchObject({
      id: MATRIX_ZOOM_IDS.y, type: 'inside', yAxisIndex: 0,
    })
  })

  it('showLabels 缺省显示格内数字，传 false 关闭', () => {
    const on: any = buildCorrelationMatrixOption(DATA, THEME)
    expect(on.series[0].label.show).toBe(true)

    const off: any = buildCorrelationMatrixOption(DATA, THEME, false)
    expect(off.series[0].label.show).toBe(false)
    // 关闭显示不影响取值口径（tooltip/格内 formatter 仍是同一条）
    // [0,1] 的 p=0.0005 → 三颗星
    expect(off.series[0].label.formatter({ value: [0, 1, 0.5] })).toBe('0.50***')
  })
})

describe('matrixVisibleCount：窗口百分比 → 可见类目数', () => {
  it('全图窗口 = 全部类目', () => {
    expect(matrixVisibleCount(50, 0, 100)).toBe(50)
  })

  it('按窗口占用比例折算并四舍五入', () => {
    expect(matrixVisibleCount(50, 0, 20)).toBe(10)
    expect(matrixVisibleCount(50, 40, 60)).toBe(10)
  })

  it('缩到极窄也至少算 1 项（不至于 0 让标签永远回不来）', () => {
    expect(matrixVisibleCount(50, 0, 1)).toBe(1)
  })

  it('非法输入兜底', () => {
    expect(matrixVisibleCount(0, 0, 100)).toBe(0)
    expect(matrixVisibleCount(50, NaN, 100)).toBe(50)
  })
})

describe('shouldShowMatrixLabels：两轴都不过密才显示数字', () => {
  it('阈值边界', () => {
    expect(shouldShowMatrixLabels(MATRIX_LABEL_MAX, MATRIX_LABEL_MAX)).toBe(true)
    expect(shouldShowMatrixLabels(MATRIX_LABEL_MAX + 1, MATRIX_LABEL_MAX)).toBe(false)
    expect(shouldShowMatrixLabels(MATRIX_LABEL_MAX, MATRIX_LABEL_MAX + 1)).toBe(false)
  })

  it('任一轴为空（无可见项）不显示', () => {
    expect(shouldShowMatrixLabels(0, 10)).toBe(false)
  })
})

describe('attachMatrixZoomLabelToggle：跨阈值才局部 setOption', () => {
  /** 假图表：getOption 返回当前窗口（模拟 notMerge 重建后也可以是全图） */
  function fakeChart() {
    const handlers: (() => void)[] = []
    const calls: any[] = []
    let offCalls = 0
    const zoom = {
      x: { start: 0, end: 100 },
      y: { start: 0, end: 100 },
    }
    return {
      handlers,
      calls,
      zoom,
      get offCalls() { return offCalls },
      chart: {
        on: (_ev: 'dataZoom', h: () => void) => { handlers.push(h) },
        off: () => { offCalls += 1 },
        setOption: (o: unknown) => { calls.push(o) },
        getOption: () => ({
          dataZoom: [
            { id: MATRIX_ZOOM_IDS.x, ...zoom.x },
            { id: MATRIX_ZOOM_IDS.y, ...zoom.y },
          ],
        }),
      },
    }
  }

  it('50 项起步不显字，放大到 ≤16×16 显字，缩回全图再隐字', () => {
    const { handlers, calls, zoom, chart } = fakeChart()
    const detach = attachMatrixZoomLabelToggle(chart as any, 50)
    expect(handlers).toHaveLength(1)

    // 全图 50×50：初始就不显字，未跨阈值 → 不 setOption
    handlers[0]()
    expect(calls).toHaveLength(0)

    // 缩到各 16 项（32% 窗口）：数字恢复
    zoom.x = { start: 42, end: 74 }
    zoom.y = { start: 42, end: 74 }
    handlers[0]()
    expect(calls.at(-1)).toEqual({ series: [{ label: { show: true } }] })

    // 同一档位内的连续事件不重复 setOption
    const before = calls.length
    zoom.x = { start: 44, end: 74 }
    handlers[0]()
    expect(calls).toHaveLength(before)

    // 缩回全图：数字再次隐藏
    zoom.x = { start: 0, end: 100 }
    zoom.y = { start: 0, end: 100 }
    handlers[0]()
    expect(calls.at(-1)).toEqual({ series: [{ label: { show: false } }] })

    detach()
  })

  it('重建后从真实窗口重读，不受旧闭包影响', () => {
    const { handlers, calls, zoom, chart } = fakeChart()
    attachMatrixZoomLabelToggle(chart as any, 50)

    // 先放大显字
    zoom.x = { start: 42, end: 74 }
    zoom.y = { start: 42, end: 74 }
    handlers[0]()
    expect(calls.at(-1)).toEqual({ series: [{ label: { show: true } }] })

    // 模拟 notMerge 重建把窗口重置回全图（主题切换/keep-alive 恢复）：
    // 若闭包累积旧窗口会误判"仍是 16 项"，这里必须读真实状态 → 隐藏数字
    zoom.x = { start: 0, end: 100 }
    zoom.y = { start: 0, end: 100 }
    handlers[0]()
    expect(calls.at(-1)).toEqual({ series: [{ label: { show: false } }] })
  })

  it('解绑时 off 掉同一处理器', () => {
    const fc = fakeChart()
    const detach = attachMatrixZoomLabelToggle(fc.chart as any, 12)
    expect(fc.offCalls).toBe(0)
    detach()
    expect(fc.offCalls).toBe(1)
  })

  it('初始参数就 ≤16 时默认显字；全图事件不触发切换', () => {
    const { handlers, calls, chart } = fakeChart()
    attachMatrixZoomLabelToggle(chart as any, 12)
    handlers[0]()
    expect(calls).toHaveLength(0) // 全图 12×12，仍显字
  })
})
