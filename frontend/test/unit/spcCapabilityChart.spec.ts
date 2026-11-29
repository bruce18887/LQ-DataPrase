import { describe, expect, it } from 'vitest'
import { buildCapabilityChartOption } from '../../src/pages/analysis/spc/capabilityChartOption'
import { capabilityFixture } from './spcTestUtils'

function capabilityTheme() {
  return {
    colors: {
      errorColor: '#d00', warnColor: '#e80', brandColor: '#00d',
      seriesColors: ['#111', '#222'],
    },
    base: {
      legend: { textStyle: { color: '#aaa' } },
      tooltip: { textStyle: { color: '#bbb' } },
      grid: { borderColor: '#ccc' },
      xAxis: { axisLabel: { color: '#ddd' }, nameTextStyle: { color: '#eee' } },
      yAxis: { axisLabel: { color: '#ddd' }, nameTextStyle: { color: '#eee' } },
    },
    fontFamily: 'fake-font',
    micro: 8,
    dense: 10,
    toolbox: ({ name, right, top }: { name: string; right: number; top: number }) => ({
      feature: { saveAsImage: { name } }, right, top,
    }),
    formatAxisValue: (value: number) => `axis(${value})`,
    formatMetric: (value: number | null | undefined) => `metric(${value})`,
  }
}

describe('能力趋势图 option', () => {
  it('y 轴从 0 起，图例包含阈值与低 Cpk 点，不再有尾组散点', () => {
    const option = buildCapabilityChartOption(capabilityFixture(), capabilityTheme())
    expect(option.yAxis.min).toBe(0)
    expect(option.legend.data).toEqual(['Cp', 'Cpk', 'B 阈值', '低 Cpk 点'])
    expect(option.series.map((series: any) => series.name)).toEqual(['Cp', 'Cpk', 'B 阈值', '低 Cpk 点'])
    expect(option.series[0].connectNulls).toBe(false)
    expect(option.series[1].connectNulls).toBe(false)
    expect(JSON.stringify(option)).not.toContain('markPoint')
  })

  it('存在负 Cpk 时 y 轴下限包住负值，不把点裁到 0', () => {
    const fixture = capabilityFixture()
    fixture.points[1] = { ...fixture.points[1], cp: 0.5, cpk: -0.5 }
    const option = buildCapabilityChartOption(fixture, capabilityTheme())
    expect(option.yAxis.min).toBeLessThan(-0.5)
    const lowDot = option.series[3].data.find((item: any) => item.value[0] === 2)
    expect(lowDot.value[1]).toBe(-0.5)
  })

  it('低于 B 阈值的 Cpk 用独立红点系列，坐标取真实桶号', () => {
    const option = buildCapabilityChartOption(capabilityFixture(), capabilityTheme())
    const lowSeries = option.series[3]
    expect(lowSeries.data).toHaveLength(1)
    expect(lowSeries.data[0].value).toEqual([2, 0])
    expect(lowSeries.itemStyle.color).toBe('#d00')
    expect(lowSeries.label).toBeUndefined()
  })

  it('B 阈值线只画一次并在末端标注数值', () => {
    const fixture = capabilityFixture()
    const option = buildCapabilityChartOption(fixture, capabilityTheme())
    const threshold = option.series[2]
    expect(threshold.data).toEqual([fixture.meta.cpk_b, fixture.meta.cpk_b])
    expect(threshold.symbol).toBe('none')
    expect(threshold.silent).toBe(true)
    expect(threshold.endLabel.show).toBe(true)
    expect(threshold.endLabel.formatter()).toContain('axis(1.33)')
    expect(threshold.endLabel.formatter()).toContain('B 阈值')
  })

  it('尾组用 Cpk 上的竖向标记而不是 y=0 散点', () => {
    const option = buildCapabilityChartOption(capabilityFixture(), capabilityTheme())
    const markLine = option.series[1].markLine
    expect(markLine.data).toEqual([{ xAxis: 2 }])
    expect(markLine.label.formatter).toBe('尾组')
    expect(markLine.lineStyle.type).toBe('dashed')
    const noTail = capabilityFixture()
    noTail.points = noTail.points.map((point) => ({ ...point, is_tail: false }))
    expect(buildCapabilityChartOption(noTail, capabilityTheme()).series[1]).not.toHaveProperty('markLine')
  })

  it('tooltip 复用 4 位小数与桶明细，阈值线不触发 tooltip', () => {
    const option = buildCapabilityChartOption(capabilityFixture(), capabilityTheme())
    const html = option.tooltip.formatter({ dataIndex: 1 })
    expect(html).toContain('第 2 桶')
    expect(html).toContain('Mean: 9.0000')
    expect(html).toContain('Cpk: 0.0000')
    expect(option.series[2].tooltip).toBeUndefined()
  })
})
