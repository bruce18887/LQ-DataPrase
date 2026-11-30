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

/**
 * ANALYSIS-7：轴域算式的量级边界。旧实现用 `Math.round(v * 1e10) / 1e10` 收尾巴噪声，
 * 在 1e-12 量级把非零步长压成 0（轴坍到零线上），在 1e306 量级让乘法溢出成 Infinity
 * （ECharts 拿到非有限 domain）。这里只钉「轴域是否仍然有效」，不钉具体刻度值。
 */
describe('I-MR 轴域在极端量级下仍然有效', () => {
  it('微小有限值给出非零步长与有限上下界', () => {
    const bounds = calculateImrAxisBounds([1e-12, 2e-12, 3e-12], [])!
    expect(bounds.step).toBeGreaterThan(0)
    expect(Number.isFinite(bounds.step)).toBe(true)
    expect(Number.isFinite(bounds.min)).toBe(true)
    expect(Number.isFinite(bounds.max)).toBe(true)
    expect(bounds.min).toBeLessThan(1e-12)
    expect(bounds.max).toBeGreaterThan(3e-12)
    expect(bounds.max - bounds.min).toBeGreaterThan(0)
  })

  it('巨大有限值不溢出成 Infinity', () => {
    const bounds = calculateImrAxisBounds([1e306, 2e306, 3e306], [])!
    expect(Number.isFinite(bounds.min)).toBe(true)
    expect(Number.isFinite(bounds.max)).toBe(true)
    expect(Number.isFinite(bounds.step)).toBe(true)
    expect(bounds.min).toBeLessThan(1e306)
    expect(bounds.max).toBeGreaterThan(3e306)
    expect(bounds.step).toBeGreaterThan(0)
  })

  it('连 5% 余量都已溢出到不可表示时返回 null，交回 ECharts 自动定标', () => {
    expect(calculateImrAxisBounds([Number.MAX_VALUE / 2, Number.MAX_VALUE], [])).toBeNull()
    expect(calculateImrAxisBounds([-Number.MAX_VALUE, -Number.MAX_VALUE / 2], [])).toBeNull()
  })

  it('微小负均值不被压回 0（承 2026-11-29「SPC 图表的静默裁切」：负值合法，别裁）', () => {
    const bounds = calculateImrAxisBounds([-3e-12, -1e-12], [-4e-12, -2e-12, -1e-13])!
    expect(bounds.min).toBeLessThan(0)
    expect(bounds.step).toBeGreaterThan(0)
    expect(bounds.min).toBeLessThanOrEqual(-4e-12)
    expect(bounds.max).toBeGreaterThanOrEqual(-1e-13)
    expect(bounds.min).toBeLessThan(bounds.max)
  })

  it('单值、恒定列、全零列都不退化成单点轴域', () => {
    const single = calculateImrAxisBounds([42], [])!
    expect(single.min).toBeLessThan(42)
    expect(single.max).toBeGreaterThan(42)
    expect(single.step).toBeGreaterThan(0)
    const zeros = calculateImrAxisBounds([0, 0, 0], [])!
    expect(zeros.min).toBeLessThan(0)
    expect(zeros.max).toBeGreaterThan(0)
    expect(zeros.step).toBeGreaterThan(0)
    const hugeConstant = calculateImrAxisBounds([5e300, 5e300], [])!
    expect(Number.isFinite(hugeConstant.max)).toBe(true)
    expect(hugeConstant.min).toBeLessThan(hugeConstant.max)
  })

  it('空输入返回 null，非有限输入被过滤而不是污染轴域', () => {
    expect(calculateImrAxisBounds([], [])).toBeNull()
    expect(calculateImrAxisBounds([Number.NaN], [Number.POSITIVE_INFINITY])).toBeNull()
    const mixed = calculateImrAxisBounds([1, 2, Number.NaN, Number.POSITIVE_INFINITY], [])!
    expect(Number.isFinite(mixed.min)).toBe(true)
    expect(Number.isFinite(mixed.max)).toBe(true)
    expect(mixed.min).toBeLessThanOrEqual(1)
    expect(mixed.max).toBeGreaterThanOrEqual(2)
  })

  it('minZero 只把 MR 下界抬到 0 起，不带进 I 轴', () => {
    const mr = calculateImrAxisBounds([0, 0.2, 0.4], [0, 0.3, 0.6], { minZero: true })!
    expect(mr.min).toBe(0)
    expect(mr.step).toBeGreaterThan(0)
    const i = calculateImrAxisBounds([-0.4, -0.2, 0], [-0.6, -0.3, 0])!
    expect(i.min).toBeLessThan(0)
    expect(i.min).toBeLessThanOrEqual(-0.6)
  })

  it('option 的 I 轴在负值列上仍是有限且带负下限', () => {
    const option = buildImrChartOption(imrFixture(), fakeImrTheme())
    const iAxis = axisOf(option, 0)
    expect(Number.isFinite(iAxis.min)).toBe(true)
    expect(Number.isFinite(iAxis.max)).toBe(true)
    expect(iAxis.min).toBeLessThan(0)
    expect(axisOf(option, 1).min).toBe(0)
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
