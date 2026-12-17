import { describe, expect, it } from 'vitest'

import {
  buildCorrelationScatterOption,
  formatSpecNote,
} from '../../src/pages/analysis/composables/scatter-option'

const THEME = {
  textColor: '#111',
  axisLineColor: '#ccc',
  tooltipBg: '#fff',
  tooltipBorder: '#ccc',
  tooltipText: '#111',
  regressionColor: '#f00',
  siteColors: ['#1', '#2', '#3', '#4', '#5', '#6', '#7', '#8'],
  limitColor: '#C62828',
}

const AXIS = {
  axisModeX: 'data' as const,
  axisModeY: 'data' as const,
  sigmaX: 3,
  sigmaY: 3,
  customMinX: 0,
  customMaxX: 1,
  customMinY: 0,
  customMaxY: 1,
  outlierHandling: 'keep',
}

/** data 模式轴范围 = 数据 min/max 外扩半程：x∈[-0.5,5.5]，y∈[0.5,6.5] */
const RESULT = {
  param_x: 'VDD',
  param_y: 'IDD',
  pearson_r: 0.5,
  n: 4,
  series_data: [{ name: 'Site 1', data: [[1, 2], [2, 3], [3, 4], [4, 5]] }],
  x_meta: { unit: 'V', lower_limit: 1.2, upper_limit: 4.0 },
  y_meta: { unit: 'mA', lower_limit: 2.5, upper_limit: 6.0 },
}

function build(result: Record<string, unknown> = RESULT) {
  return buildCorrelationScatterOption({
    result, theme: THEME, isLarge: false, showRegression: false, axis: AXIS,
  }) as any
}

function limitItems(option: any): any[] {
  const series = (option.series || []).find((s: any) => s.name === '规格限')
  return series?.markLine?.data ?? []
}

describe('散点轴名/tooltip 带单位', () => {
  it('轴名追加单位（SerialChart 同款 param (unit)）', () => {
    const option = build()
    expect(option.xAxis.name).toBe('VDD (V)')
    expect(option.yAxis.name).toBe('IDD (mA)')
  })

  it('无单位时轴名不变', () => {
    const option = build({
      ...RESULT,
      x_meta: { unit: '', lower_limit: null, upper_limit: null },
    })
    expect(option.xAxis.name).toBe('VDD')
  })

  it('tooltip 数值带单位', () => {
    const option = build()
    const text = option.tooltip.formatter({ seriesName: 'Site 1', value: [2, 3] })
    expect(text).toBe('Site 1<br/>VDD: 2.0000 V<br/>IDD: 3.0000 mA')
  })
})

describe('散点规格限 markLine', () => {
  it('X 竖向、Y 横向各两条，落在可视范围内才画', () => {
    const items = limitItems(build())
    expect(items).toHaveLength(4)
    expect(items).toEqual(expect.arrayContaining([
      expect.objectContaining({ xAxis: 1.2, label: expect.objectContaining({ formatter: 'LSL' }) }),
      expect.objectContaining({ xAxis: 4, label: expect.objectContaining({ formatter: 'USL' }) }),
      expect.objectContaining({ yAxis: 2.5, label: expect.objectContaining({ formatter: 'LSL' }) }),
      expect.objectContaining({ yAxis: 6, label: expect.objectContaining({ formatter: 'USL' }) }),
    ]))
    // 限值线不抢鼠标（silent），标色走主题 limitColor
    const series = build().series.find((s: any) => s.name === '规格限')
    expect(series.silent).toBe(true)
    expect(items[0].lineStyle.color).toBe('#C62828')
  })

  it('范围外的限值不画（轴范围是用户口径，不静默扩张）', () => {
    const option = build({
      ...RESULT,
      x_meta: { unit: 'V', lower_limit: 1.2, upper_limit: 100 },
    })
    const items = limitItems(option)
    expect(items.some((i: any) => i.xAxis === 100)).toBe(false)
    expect(items.some((i: any) => i.xAxis === 1.2)).toBe(true)
  })

  it('单侧限只画一侧', () => {
    const option = build({
      ...RESULT,
      x_meta: { unit: 'V', lower_limit: 1.2, upper_limit: null },
    })
    const items = limitItems(option)
    expect(items.filter((i: any) => 'xAxis' in i)).toHaveLength(1)
    expect(items.filter((i: any) => 'yAxis' in i)).toHaveLength(2)
  })

  it('两轴都无限值时不产生限值 series', () => {
    const option = build({
      ...RESULT,
      x_meta: { unit: 'V', lower_limit: null, upper_limit: null },
      y_meta: { unit: 'mA', lower_limit: null, upper_limit: null },
    })
    expect(limitItems(option)).toHaveLength(0)
    expect((option.series || []).some((s: any) => s.name === '规格限')).toBe(false)
  })
})

describe('formatSpecNote：卡底规格注记', () => {
  it('双侧限 + 单位', () => {
    expect(formatSpecNote(RESULT.x_meta, RESULT.y_meta))
      .toBe('X 规格: 1.2 ~ 4 V · Y 规格: 2.5 ~ 6 mA')
  })

  it('单侧限用 ≥ / ≤', () => {
    expect(formatSpecNote({ unit: 'V', lower_limit: 1.2, upper_limit: null },
      { unit: '', lower_limit: null, upper_limit: 6 }))
      .toBe('X 规格: ≥ 1.2 V · Y 规格: ≤ 6')
  })

  it('一侧无限制时显式写「无规格限」', () => {
    expect(formatSpecNote(
      { unit: 'V', lower_limit: null, upper_limit: null },
      RESULT.y_meta))
      .toBe('X 规格: 无规格限 · Y 规格: 2.5 ~ 6 mA')
  })

  it('两轴都无限制（或无 meta）→ 空串（不注记）', () => {
    expect(formatSpecNote(
      { unit: 'V', lower_limit: null, upper_limit: null },
      { unit: 'mA', lower_limit: null, upper_limit: null })).toBe('')
    expect(formatSpecNote(undefined, undefined)).toBe('')
    expect(formatSpecNote(null, null)).toBe('')
  })

  it('NaN/null 数值不被当成真限值', () => {
    expect(formatSpecNote(
      { unit: '', lower_limit: NaN, upper_limit: null }, RESULT.y_meta))
      .toBe('X 规格: 无规格限 · Y 规格: 2.5 ~ 6 mA')
  })
})
