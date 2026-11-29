import { readFileSync } from 'node:fs'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import { describe, expect, it } from 'vitest'

import type { SpcImrResponse } from '../../src/types'

let moduleSeq = 0

async function imrChartExports(): Promise<Record<string, (...args: any[]) => any>> {
  const source = readFileSync(new URL('../../src/pages/analysis/components/spc/ImrChart.vue', import.meta.url), 'utf8')
  const block = source.match(/<script lang="ts">([\s\S]*?)<\/script>/)
  expect(block).not.toBeNull()
  const js = transpileModule(block![1], {
    compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2023 },
  }).outputText
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}#${moduleSeq++}`)
}

function trailingInvalidFixture(): SpcImrResponse {
  const raw = [
    0, 0, 10, 0, 0, 0, 0, 0, 0, 0,
    null,
    0, 0, 0, 0, 0, 0, -8, 0,
    null,
    8,
    null,
    null,
  ]
  const points = raw.flatMap((value, row_index) => value === null ? [] : [{
    row_index, serial: `S${row_index + 1}`, value, beyond_i_limit: false,
  }])
  const movingRanges = raw.slice(1).flatMap((value, offset) => {
    const previous = raw[offset]
    return previous === null || value === null ? [] : [{
      row_index: offset + 1, value: Math.abs(value - previous), beyond_mr_limit: false,
    }]
  })
  return {
    file_id: 1,
    filename: 'x.csv',
    param: 'P',
    excluded_row_count: 0,
    bin1_only: false,
    points,
    moving_ranges: movingRanges,
    limits: {
      i_cl: 0, i_ucl: 5, i_lcl: -5,
      mr_bar: 2, mr_cl: 2, mr_ucl: 4, mr_lcl: 0, sigma_hat: 2,
    },
    violations: [
      { kind: 'I', row_index: 2, reason: 'above_ucl', value: 10 },
      { kind: 'I', row_index: 17, reason: 'below_lcl', value: -8 },
      { kind: 'I', row_index: 20, reason: 'above_ucl', value: 8 },
      { kind: 'MR', row_index: 2, reason: 'above_ucl', value: 10 },
      { kind: 'MR', row_index: 18, reason: 'above_ucl', value: 8 },
    ],
    insufficient_data: false,
    sampling: { total_points: points.length, returned_points: points.length, downsampled: false },
  }
}

function theme() {
  return {
    colors: { errorColor: '#d00', brandColor: '#00d', seriesColors: ['#111', '#222'] },
    base: {
      legend: { textStyle: {} }, tooltip: { textStyle: {} }, grid: {},
      xAxis: { axisLabel: {}, nameTextStyle: {} },
      yAxis: { axisLabel: {}, nameTextStyle: {} },
    },
    fontFamily: 'fake-font', micro: 8, dense: 10,
    toolbox: ({ name, right, top }: { name: string; right: number; top: number }) => ({
      feature: { saveAsImage: { name } }, right, top,
    }),
    formatAxisValue: (value: number) => String(value),
    formatImrTooltip: () => '',
  }
}

describe('I-MR shared X domain', () => {
  it('尾随无效行使 I/MR 行域不同，但两轴共享覆盖全部行坐标的 min/max', async () => {
    const { buildImrChartOption } = await imrChartExports()
    const response = trailingInvalidFixture()
    expect(response.points.at(-1)?.row_index).toBe(20)
    expect(response.moving_ranges.at(-1)?.row_index).toBe(18)

    const option = buildImrChartOption(response, theme())
    const [iAxis, mrAxis] = option.xAxis
    expect(iAxis.min).toEqual(expect.any(Number))
    expect(iAxis.max).toEqual(expect.any(Number))
    expect(iAxis.min).toBe(mrAxis.min)
    expect(iAxis.max).toBe(mrAxis.max)

    const rowCoordinates = option.series.flatMap((series: any) => series.data.map((point: number[]) => point[0]))
    expect(iAxis.min).toBeLessThanOrEqual(Math.min(...rowCoordinates))
    expect(iAxis.max).toBeGreaterThanOrEqual(Math.max(...rowCoordinates))
  })

  it('无数据时不设置 X 轴 min/max，保留中性行为', async () => {
    const { buildImrChartOption } = await imrChartExports()
    const empty: SpcImrResponse = {
      ...trailingInvalidFixture(), points: [], moving_ranges: [], violations: [], limits: null,
      insufficient_data: true,
      sampling: { total_points: 0, returned_points: 0, downsampled: false },
    }
    const option = buildImrChartOption(empty, theme())
    expect(option.xAxis[0]).not.toHaveProperty('min')
    expect(option.xAxis[0]).not.toHaveProperty('max')
    expect(option.xAxis[1]).not.toHaveProperty('min')
    expect(option.xAxis[1]).not.toHaveProperty('max')
  })
})
