import { describe, expect, it } from 'vitest'

import {
  buildWaferOption,
  computeDieBaseSize,
  dieLabelCfg,
  diePixelSize,
  dieSeriesPatch,
  failItemTooltipLines,
  shouldPatchDieSeries,
  shouldShowBinLabels,
  zoomScaleFromWindow,
} from '../../src/pages/analysis/composables/wafer-option'

const THEME = {
  textColor: '#111',
  tooltipBg: '#fff',
  tooltipBorder: '#ccc',
  tooltipText: '#111',
  successColor: '#0a0',
  warnColor: '#fa0',
  errorColor: '#f00',
}

const DATA = {
  x_col: 'X_COORD',
  y_col: 'Y_COORD',
  stats: { total: 4, pass_count: 3, fail_count: 1 },
  wafer: { center_x: 1, center_y: 1, radius: 2, die_size: 1 },
  points: [
    { x: 0, y: 0, status: 'Pass', bin: '1' },
    { x: 1, y: 0, status: 'Pass', bin: '1' },
    { x: 0, y: 1, status: 'Pass', bin: '1' },
    { x: 1, y: 1, status: 'Fail', bin: '5' },
  ],
}

function build(overrides: Record<string, unknown> = {}) {
  return buildWaferOption({
    data: DATA,
    colorBy: 'result',
    zoneMode: false,
    showEdge: true,
    isDark: false,
    paramScale: null,
    param: '',
    colors: THEME,
    zoom: { xStart: 0, xEnd: 100, yStart: 0, yEnd: 100 },
    diePx: 3,
    showBinLabels: false,
    ...overrides,
  } as any)
}

describe('failItemTooltipLines：首/末 fail 测试项', () => {
  it('buildWaferOption 把 fail 明细带进系列数据（tooltip 的输入）', () => {
    const first = { param: 'P1', value: -1, min: 0, max: 10 }
    const last = { param: 'P9', value: 20, min: 0, max: 10 }
    const res = build({
      data: {
        ...DATA,
        points: [{ x: 0, y: 0, status: 'Fail', fail_first: first, fail_last: last }],
      },
    })
    const failSeries = res.option.series.find((s: any) => s.name === 'Fail')
    expect(failSeries.data[0]).toMatchObject({
      fail_first: first, fail_last: last,
    })
  })

  const first = { param: 'P1', value: -1.23456789, min: 0, max: 10 }

  it('首末不同项各占一行，限值与测试值保留 6 位有效数字', () => {
    const lines = failItemTooltipLines({
      fail_first: first,
      fail_last: { param: 'P3', value: 20, min: null, max: 10 },
    })
    expect(lines).toEqual([
      '首个 Fail: P1 = -1.23457 (Min 0, Max 10)',
      '末个 Fail: P3 = 20 (Min -, Max 10)',
    ])
  })

  it('首末是同一项时只显示一行并标注首=末', () => {
    expect(failItemTooltipLines({ fail_first: first, fail_last: { ...first } }))
      .toEqual(['Fail 测试项（首=末）: P1 = -1.23457 (Min 0, Max 10)'])
  })

  it('仅 Bin 失败与无 fail 项的文案', () => {
    expect(failItemTooltipLines({ only_bin_fail: true, status: 'Fail' }))
      .toEqual(['仅 Bin 失败'])
    expect(failItemTooltipLines({ status: 'Pass' })).toEqual(['无 fail 测试项'])
  })

  it('动态列名做 HTML 转义', () => {
    const lines = failItemTooltipLines({
      fail_first: { param: '<img src=x>', value: 1, min: 0, max: 2 },
      fail_last: { param: '<img src=x>', value: 1, min: 0, max: 2 },
    })
    expect(lines[0]).toContain('&lt;img src=x&gt;')
    expect(lines[0]).not.toContain('<img')
  })
})

describe('晶圆图缩放与 Bin 标注口径', () => {
  it('die 基准尺寸按 die_size/span 换算，缺几何回 8px', () => {
    // span = 1，die_size = 1 ⇒ 1/1*600*0.86
    expect(computeDieBaseSize({ die_size: 1 }, DATA.points)).toBeCloseTo(516, 5)
    expect(computeDieBaseSize(null, DATA.points)).toBe(8)
    expect(computeDieBaseSize({ die_size: 0 }, DATA.points)).toBe(8)
    // 极小 die 有 1.6px 下限
    expect(computeDieBaseSize({ die_size: 0.001 }, DATA.points)).toBe(1.6)
  })

  it('缩放倍数取两轴较小者，退化窗口不放大', () => {
    expect(zoomScaleFromWindow({ xStart: 0, xEnd: 100, yStart: 0, yEnd: 100 })).toBe(1)
    expect(zoomScaleFromWindow({ xStart: 0, xEnd: 25, yStart: 0, yEnd: 50 })).toBe(2)
    expect(zoomScaleFromWindow({ xStart: 50, xEnd: 50, yStart: 0, yEnd: 100 })).toBe(1)
  })

  it('die 像素尺寸有上下限；≥12px 才显示 Bin 号', () => {
    expect(diePixelSize(2, 3)).toBe(6)
    expect(diePixelSize(2, 1000)).toBe(64)
    expect(diePixelSize(0.1, 1)).toBe(1.6)
    expect(shouldShowBinLabels(11.9)).toBe(false)
    expect(shouldShowBinLabels(12)).toBe(true)
  })

  it('标签取 die 的 bin；无 bin 时不输出文字', () => {
    const cfg = dieLabelCfg(true, 20)
    expect(cfg.show).toBe(true)
    expect(cfg.formatter({ data: { bin: '7' } })).toBe('7')
    expect(cfg.formatter({ data: {} })).toBe('')
    expect(dieLabelCfg(false, 20).show).toBe(false)
  })

  it('缩放补丁按系列 id 只改 symbolSize/label', () => {
    const patch = dieSeriesPatch(['die-pass', 'die-fail'], 18, true)
    expect(patch).toHaveLength(2)
    expect(patch[0].id).toBe('die-pass')
    expect(patch[0].symbolSize).toEqual([18, 18])
    expect((patch[0].label as any).show).toBe(true)
  })

  it('晶圆图恒关动画（小样本走 SVG + 动画是拖动闪烁根因）', () => {
    expect(build().option.animation).toBe(false)
  })

  it('缩放补丁守卫：平移/亚像素不发，尺寸或标注显隐变化才发', () => {
    expect(shouldPatchDieSeries(10, false, 10, false)).toBe(false)
    expect(shouldPatchDieSeries(10, false, 10.01, false)).toBe(false)
    expect(shouldPatchDieSeries(10, false, 10.1, false)).toBe(true)
    expect(shouldPatchDieSeries(10, false, 10, true)).toBe(true)
    expect(shouldPatchDieSeries(10, true, 10.02, true)).toBe(false)
  })

  it('option 不再挂 slider：两个 inside dataZoom 且回填当前窗口', () => {
    const { option } = build({
      zoom: { xStart: 10, xEnd: 60, yStart: 20, yEnd: 80 },
    })
    expect(option.dataZoom.map((d: any) => d.type)).toEqual(['inside', 'inside'])
    expect(option.dataZoom[0]).toMatchObject({ id: 'wafer-zoom-x', start: 10, end: 60 })
    expect(option.dataZoom[1]).toMatchObject({ id: 'wafer-zoom-y', start: 20, end: 80 })
    expect(option.dataZoom.some((d: any) => d.type === 'slider')).toBe(false)
  })

  it('die 系列带 id/symbolSize/label，边界圆不跟随缩放', () => {
    const { option, dieSeriesIds } = build({ diePx: 5, showBinLabels: false })
    expect(dieSeriesIds).toEqual(['die-pass', 'die-fail'])
    const pass = option.series.find((s: any) => s.id === 'die-pass')
    expect(pass.symbolSize).toEqual([5, 5])
    expect(pass.label.show).toBe(false)
    // large 模式会吞掉 label，这里必须不出现
    expect(pass.large).toBeUndefined()
    const edge = option.series.find((s: any) => s.name === 'Wafer Edge')
    expect(edge.label).toBeUndefined()
    expect(edge.symbolSize).toBe(1)
  })

  it('param 档无有效值时回落判定系列并给出注记', () => {
    const pts = DATA.points.map((p) => ({ ...p }))
    const { option, note, dieSeriesIds } = build({
      data: { ...DATA, points: pts },
      colorBy: 'param',
      paramScale: { lo: 0, hi: 1, label: '按规格限 LSL→USL 归一' },
      param: 'VTH',
    })
    expect(note).toContain('回落')
    expect(dieSeriesIds).toEqual(['die-pass', 'die-fail'])
    expect(option.visualMap).toBeDefined()
  })
})
