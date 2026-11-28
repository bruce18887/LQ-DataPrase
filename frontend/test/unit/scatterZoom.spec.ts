import { describe, expect, it } from 'vitest'

import { buildCorrelationScatterOption } from '../../src/pages/analysis/composables/scatter-option'

const THEME = {
  textColor: '#111',
  axisLineColor: '#ccc',
  tooltipBg: '#fff',
  tooltipBorder: '#ccc',
  tooltipText: '#111',
  regressionColor: '#f00',
  siteColors: ['#1', '#2', '#3', '#4', '#5', '#6', '#7', '#8'],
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

const RESULT = {
  param_x: 'A',
  param_y: 'B',
  pearson_r: 0.5,
  n: 2,
  series_data: [{ name: 'Site1', data: [[0, 1], [1, 2]] }],
}

describe('相关性散点缩放口径', () => {
  it('只有两个 inside dataZoom，不再挂 slider 条', () => {
    const option: any = buildCorrelationScatterOption({
      result: RESULT,
      theme: THEME,
      isLarge: false,
      showRegression: false,
      axis: AXIS,
    })
    expect(option.dataZoom.map((d: any) => d.type)).toEqual(['inside', 'inside'])
    expect(option.dataZoom[0]).toMatchObject({ xAxisIndex: 0 })
    expect(option.dataZoom[1]).toMatchObject({ yAxisIndex: 0 })
    expect(option.dataZoom.some((d: any) => d.type === 'slider')).toBe(false)
  })
})
