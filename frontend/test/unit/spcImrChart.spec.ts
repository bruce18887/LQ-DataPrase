import { describe, expect, it } from 'vitest'
import {
  buildImrChartOption,
  buildImrChartProjection,
  calculateImrAxisBounds,
  calculateImrXBounds,
} from '../../src/pages/analysis/spc/imrChartOption'
import {
  downsampledImrFixture,
  fakeImrTheme,
  imrFixture,
  stableImrFixture,
} from './spcTestUtils'

function axisOf(option: Record<string, any>, index: number) {
  return option.yAxis[index]
}

describe('I-MR 坐标与轴域', () => {
  it('x 轴使用真实行号首尾，不做 10% 外扩', () => {
    expect(calculateImrXBounds([1, 21])).toEqual({ min: 1, max: 21 })
    expect(calculateImrXBounds([5])).toEqual({ min: 4, max: 6 })
    expect(calculateImrXBounds([])).toBeNull()
  })

  it('y 轴取 1/2/5 整齐刻度并完整包住数据与控制限', () => {
    const stable = stableImrFixture()
    const limits = stable.limits!
    const iValues = stable.points.map((point) => point.value)
    const mrValues = stable.moving_ranges.map((point) => point.value)
    const iBounds = calculateImrAxisBounds(iValues, [limits.i_lcl, limits.i_cl, limits.i_ucl])!
    const mrBounds = calculateImrAxisBounds(mrValues, [limits.mr_lcl, limits.mr_cl, limits.mr_ucl], { minZero: true })!

    expect(iBounds.min).toBeLessThanOrEqual(Math.min(...iValues, limits.i_lcl))
    expect(iBounds.max).toBeGreaterThanOrEqual(Math.max(...iValues, limits.i_ucl))
    expect(iBounds.step).toBeGreaterThan(0)
    expect(iBounds.min).toBeCloseTo(Math.round(iBounds.min / iBounds.step) * iBounds.step, 10)
    expect(iBounds.max).toBeCloseTo(Math.round(iBounds.max / iBounds.step) * iBounds.step, 10)
    expect(mrBounds.min).toBe(0)
    expect(mrBounds.max).toBeGreaterThanOrEqual(limits.mr_ucl)
    expect(mrBounds.max).toBeCloseTo(0.8, 10)
  })

  it('恒定列轴域不坍成单值，负值轴域保留负下限', () => {
    const equal = calculateImrAxisBounds([7], [7, 7, 7])!
    expect(equal.min).toBeLessThan(7)
    expect(equal.max).toBeGreaterThan(7)
    const negative = calculateImrAxisBounds([-4, -2], [-5, -3, -1])!
    expect(negative.min).toBeLessThanOrEqual(-5)
    expect(negative.max).toBeGreaterThanOrEqual(-1)
    expect(negative.min).toBeLessThan(negative.max)
    expect(calculateImrAxisBounds([Number.NaN, Infinity, -Infinity], [])).toBeNull()
  })

  it('option 的 x 轴用首尾行号并带刻度格式化，MR 轴从 0 起', () => {
    const fixture = imrFixture()
    const option = buildImrChartOption(fixture, fakeImrTheme())
    expect(option.xAxis[0]).toMatchObject({ min: 1, max: 21 })
    expect(option.xAxis[1]).toMatchObject({ min: 1, max: 21 })
    expect(option.xAxis[1].axisLabel.formatter(10999.9)).toBe('axis(10999.9)')
    expect(option.xAxis[0].axisLabel.show).toBe(false)
    expect(axisOf(option, 1).min).toBe(0)
    expect(axisOf(option, 0).min).toBeLessThanOrEqual(fixture.limits!.i_lcl)
    expect(axisOf(option, 0).max).toBeGreaterThanOrEqual(fixture.limits!.i_ucl)
  })
})

describe('I-MR 控制线与降采样可读性', () => {
  it('三条控制线保留，但中心线不再挤占右缘标签', () => {
    const option = buildImrChartOption(stableImrFixture(), fakeImrTheme())
    expect(option.series[0].markLine.data.map((line: any) => line.name)).toEqual(['I UCL', 'I CL', 'I LCL'])
    expect(option.series[1].markLine.data.map((line: any) => line.name)).toEqual(['MR UCL', 'MR CL', 'MR LCL'])
    const byName = (name: string) => option.series[0].markLine.data.find((line: any) => line.name === name)
    expect(byName('I UCL').label.show).toBe(true)
    expect(byName('I LCL').label.show).toBe(true)
    expect(byName('I CL').label.show).toBe(false)
    expect(option.grid[0].right).toBeGreaterThanOrEqual(88)
    expect(option.grid[1].right).toBeGreaterThanOrEqual(88)
  })

  it('控制限合并时仍输出合并标签，不额外拆行', () => {
    const constant = buildImrChartOption(imrFixture(Array(20).fill(10)), fakeImrTheme())
    expect(constant.series[0].markLine.data).toHaveLength(1)
    expect(constant.series[0].markLine.data[0]).toMatchObject({ name: 'I UCL / CL / LCL' })
    expect(constant.series[0].markLine.data[0].label.show).not.toBe(false)
  })

  it('MR 的 LCL 恒为 0 且压在轴线上时隐藏 LCL 标签，避免与 UCL 标签叠加', () => {
    const raw = Array.from({ length: 100 }, (_, index) => index === 50 ? 1000 : 0)
    const option = buildImrChartOption(imrFixture(raw), fakeImrTheme())
    const mrLines = option.series[1].markLine.data
    expect(mrLines.find((line: any) => line.name === 'MR UCL').label.show).toBe(true)
    expect(mrLines.find((line: any) => line.name === 'MR LCL').label.show).toBe(false)
    const stable = buildImrChartOption(stableImrFixture(), fakeImrTheme())
    expect(stable.series[1].markLine.data.find((line: any) => line.name === 'MR LCL').label.show).toBe(false)
    expect(stable.series[0].markLine.data.find((line: any) => line.name === 'I LCL').label.show).toBe(true)
  })

  it('点数多或已降采样时隐藏点符号，超限散点仍绘制', () => {
    const normal = buildImrChartOption(imrFixture(), fakeImrTheme())
    expect(normal.series[0].showSymbol).toBe(true)
    expect(normal.series[1].showSymbol).toBe(true)
    const downsampled = buildImrChartOption(downsampledImrFixture(), fakeImrTheme())
    expect(downsampled.series[0].showSymbol).toBe(false)
    expect(downsampled.series[1].showSymbol).toBe(false)
    expect(downsampled.series[3].data).toEqual([[52, 7]])
    const dense = imrFixture(Array.from({ length: 400 }, (_, index) => index % 2))
    expect(buildImrChartOption(dense, fakeImrTheme()).series[0].showSymbol).toBe(false)
  })

  it('tooltip 使用 4 位小数格式器，坐标与越限方向保持', () => {
    const option = buildImrChartOption(imrFixture(), fakeImrTheme())
    const html = option.tooltip.formatter({ seriesName: 'I 超限', value: [3, 10] })
    expect(html).toContain('行号: 3')
    expect(html).toContain('数值: metric(10)')
    expect(html).toContain('越限方向: 高于 UCL')
    expect(option.series[0].markLine.label.formatter({ name: 'I UCL', value: 10.005 }))
      .toBe('I UCL axis(10.005)')
  })

  it('投影仍按原始行号坐标并完整保留异常散点', () => {
    const projection = buildImrChartProjection(imrFixture())
    expect(projection.iData).toHaveLength(20)
    expect(projection.iData[2]).toEqual([3, 10])
    expect(projection.iViolationData).toEqual([[3, 10], [18, -8]])
    expect(projection.mrViolationData).toEqual([[3, 10], [4, 10], [18, 8], [19, 8]])
  })
})
