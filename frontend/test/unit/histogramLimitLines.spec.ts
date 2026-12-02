/**
 * T2：直方图限值线分组 + X 轴并集（B2 需求 5，2026-12-02）。
 *
 * 承重判据：
 * ① 旧组（规格限 / CL / 3σ/4σ/6σ）的名称、颜色、线型（width/type）、标签文本与
 *    position、组顺序，必须与 `HistogramChart.vue` 旧内联实现**逐字一致**——既有
 *    e2e 正是按这些字面量取线（`custom-limit-cpk` 取 `CL Low/High`，`outlier-handling`
 *    取 `LSL/USL/3σ下限`），改一个字符等于把契约悄悄改掉；
 * ② 范围组只认当前档位：RDL/CL 不加（RDL 原限就是它自己；CL 由「自定义限」组承担）、
 *    端点缺一侧不加（半截线比不画更误导），且恒追加在 σ 组之后（后画在上，与复选框
 *    重合时靠颜色区分）；
 * ③ 轴 = bin ∪ RDL ∪ 范围 的并集再加原有 padding：切档后 RDL 线不得被静默裁掉，
 *    且 RDL 档（无范围）时结果与旧公式逐字相同。组件只在 Limit 勾选时才把 RDL
 *    两端交给本函数（未显示的线不该撑宽轴），这条闸在 HistogramChart.vue。
 */
import { describe, expect, it } from 'vitest'

import {
  buildHistogramLimitGroups,
  histogramAxisBounds,
  resolveRangeEndpoints,
  type HistogramLimitInput,
} from '../../src/pages/analysis/composables/histogramLimitLines'

function input(over: Partial<HistogramLimitInput> = {}): HistogramLimitInput {
  return {
    rangeType: 'RDL',
    chartConfig: ['limit', 's3', 's4', 's6'],
    isDark: false,
    lowerLimit: 0,
    upperLimit: 10,
    customLow: null,
    customHigh: null,
    dataMin: 0.5,
    dataMax: 9.5,
    s3Min: 2,
    s3Max: 8,
    s4Min: 1,
    s4Max: 9,
    s6Min: -1,
    s6Max: 11,
    ...over,
  }
}

describe('resolveRangeEndpoints — 只认当前档位，缺一侧即 null', () => {
  it('RDL 档恒 null（原限就是它自己，不叠第二条）', () => {
    expect(resolveRangeEndpoints(input())).toBeNull()
  })

  it('DR → dataMin/dataMax', () => {
    expect(resolveRangeEndpoints(input({ rangeType: 'DR', dataMin: 1.25, dataMax: 8.75 })))
      .toEqual({ low: 1.25, high: 8.75 })
  })

  it('CL → customLow/customHigh（单边或缺值 → null）', () => {
    expect(resolveRangeEndpoints(input({ rangeType: 'CL', customLow: 3, customHigh: 7 })))
      .toEqual({ low: 3, high: 7 })
    expect(resolveRangeEndpoints(input({ rangeType: 'CL', customLow: 3, customHigh: null }))).toBeNull()
    expect(resolveRangeEndpoints(input({ rangeType: 'CL', customLow: null, customHigh: null }))).toBeNull()
  })

  it('S3/S4/S6 → 对应 σ 值', () => {
    expect(resolveRangeEndpoints(input({ rangeType: 'S3' }))).toEqual({ low: 2, high: 8 })
    expect(resolveRangeEndpoints(input({ rangeType: 'S4' }))).toEqual({ low: 1, high: 9 })
    expect(resolveRangeEndpoints(input({ rangeType: 'S6' }))).toEqual({ low: -1, high: 11 })
    expect(resolveRangeEndpoints(input({ rangeType: 'S3', s3Max: null }))).toBeNull()
  })

  it('未知档位 → null（不猜）', () => {
    expect(resolveRangeEndpoints(input({ rangeType: 'XX' }))).toBeNull()
  })
})

describe('buildHistogramLimitGroups — 旧组逐字不变', () => {
  it('RDL（light）：组序/名称/颜色/线型/标签/position 与旧内联实现逐字一致，且无范围组', () => {
    expect(buildHistogramLimitGroups(input())).toEqual([
      {
        name: '规格限',
        color: '#C62828',
        items: [
          { xAxis: 0, lineStyle: { color: '#C62828', width: 3, type: 'dashed' }, label: { show: true, formatter: 'LSL', position: 'end' } },
          { xAxis: 10, lineStyle: { color: '#C62828', width: 3, type: 'dashed' }, label: { show: true, formatter: 'USL', position: 'end' } },
        ],
      },
      {
        name: '3σ线',
        color: '#1565C0',
        items: [
          { xAxis: 2, lineStyle: { color: '#1565C0', width: 3, type: 'dotted' }, label: { show: true, formatter: '3σ下限', position: 'insideEndTop' } },
          { xAxis: 8, lineStyle: { color: '#1565C0', width: 3, type: 'dotted' }, label: { show: true, formatter: '3σ上限', position: 'insideEndTop' } },
        ],
      },
      {
        name: '4σ线',
        color: '#00838F',
        items: [
          { xAxis: 1, lineStyle: { color: '#00838F', width: 3, type: 'dotted' }, label: { show: true, formatter: '4σ下限', position: 'insideEndTop' } },
          { xAxis: 9, lineStyle: { color: '#00838F', width: 3, type: 'dotted' }, label: { show: true, formatter: '4σ上限', position: 'insideEndTop' } },
        ],
      },
      {
        name: '6σ线',
        color: '#E65100',
        items: [
          { xAxis: -1, lineStyle: { color: '#E65100', width: 3, type: 'dotted' }, label: { show: true, formatter: '6σ下限', position: 'insideEndTop' } },
          { xAxis: 11, lineStyle: { color: '#E65100', width: 3, type: 'dotted' }, label: { show: true, formatter: '6σ上限', position: 'insideEndTop' } },
        ],
      },
    ])
  })

  it('RDL（night）：规格限/σ 线沿用提亮色（旧实现同源）', () => {
    const groups = buildHistogramLimitGroups(input({ isDark: true }))
    expect(groups.map((g) => g.color)).toEqual(['#ef5350', '#64B5F6', '#4DD0E1', '#FFB74D'])
    expect(groups.every((g) => !g.name.includes('范围'))).toBe(true)
  })

  it('chartConfig 控制规格限与 σ 组（关掉的组不出现）', () => {
    const onlyLimit = buildHistogramLimitGroups(input({ chartConfig: ['limit'] }))
    expect(onlyLimit.map((g) => g.name)).toEqual(['规格限'])
    const onlyS6 = buildHistogramLimitGroups(input({ chartConfig: ['s6'] }))
    expect(onlyS6.map((g) => g.name)).toEqual(['6σ线'])
  })

  it('限值缺一侧 → 只画 σ 组，规格限整组不画（半截 LSL/USL 更误导）', () => {
    expect(buildHistogramLimitGroups(input({ lowerLimit: null })).map((g) => g.name))
      .toEqual(['3σ线', '4σ线', '6σ线'])
    expect(buildHistogramLimitGroups(input({ upperLimit: null })).map((g) => g.name))
      .toEqual(['3σ线', '4σ线', '6σ线'])
  })
})

describe('buildHistogramLimitGroups — 范围组', () => {
  it('DR：范围组用数据 min/max、范围紫、dashed 3px，追加在最后', () => {
    const groups = buildHistogramLimitGroups(input({ rangeType: 'DR', dataMin: 1.25, dataMax: 8.75 }))
    const last = groups.at(-1)!
    expect(last.name).toBe('范围限')
    expect(last.color).toBe('#8E24AA')
    expect(last.items).toEqual([
      { xAxis: 1.25, lineStyle: { color: '#8E24AA', width: 3, type: 'dashed' }, label: { show: true, formatter: 'DR下限', position: 'insideEndBottom' } },
      { xAxis: 8.75, lineStyle: { color: '#8E24AA', width: 3, type: 'dashed' }, label: { show: true, formatter: 'DR上限', position: 'insideEndBottom' } },
    ])
    expect(groups.map((g) => g.name)).toEqual(['规格限', '3σ线', '4σ线', '6σ线', '范围限'])
  })

  it('DR（night）：范围紫取提亮值 #CE93D8', () => {
    const groups = buildHistogramLimitGroups(input({ rangeType: 'DR', isDark: true }))
    expect(groups.at(-1)!.color).toBe('#CE93D8')
    expect(groups.at(-1)!.items[0].lineStyle.color).toBe('#CE93D8')
  })

  it('CL 双值：只保留「自定义限」组（紫 2px + CL Low/High），不再追加范围组', () => {
    const groups = buildHistogramLimitGroups(input({ rangeType: 'CL', customLow: 3, customHigh: 7 }))
    // 收敛为单组：「自定义限」本身就是 CL 档的当前范围线，再加一组同值同文只是字叠字
    expect(groups.map((g) => g.name)).toEqual(['规格限', '自定义限', '3σ线', '4σ线', '6σ线'])
    expect(groups.map((g) => g.name), 'CL 档不该再有范围组').not.toContain('范围限')
    expect(groups[1]).toEqual({
      name: '自定义限',
      color: '#8E24AA',
      items: [
        { xAxis: 3, lineStyle: { color: '#8E24AA', width: 2, type: 'dashed' }, label: { show: true, formatter: 'CL Low', position: 'insideEndTop' } },
        { xAxis: 7, lineStyle: { color: '#8E24AA', width: 2, type: 'dashed' }, label: { show: true, formatter: 'CL High', position: 'insideEndTop' } },
      ],
    })
  })

  it('CL 单边：既无「自定义限」也无范围组', () => {
    const groups = buildHistogramLimitGroups(input({ rangeType: 'CL', customLow: 3, customHigh: null }))
    expect(groups.map((g) => g.name)).toEqual(['规格限', '3σ线', '4σ线', '6σ线'])
  })

  it('S3：σ 组（勾选时）与范围组同时存在——值相同、颜色不同、范围组在后', () => {
    const groups = buildHistogramLimitGroups(input({ rangeType: 'S3' }))
    const sigma = groups.find((g) => g.name === '3σ线')!
    const range = groups.find((g) => g.name === '范围限')!
    expect(sigma.items.map((i) => i.xAxis)).toEqual(range.items.map((i) => i.xAxis))
    expect(range.color).not.toBe(sigma.color)
    expect(groups.indexOf(range)).toBeGreaterThan(groups.indexOf(sigma))
    expect(range.items.map((i) => i.label.formatter)).toEqual(['S3下限', 'S3上限'])
  })

  it('S4/S6：范围组跟着档位取对应 σ 值', () => {
    const s4 = buildHistogramLimitGroups(input({ rangeType: 'S4', chartConfig: [] }))
    expect(s4).toHaveLength(1)
    expect(s4[0].items.map((i) => [i.label.formatter, i.xAxis])).toEqual([['S4下限', 1], ['S4上限', 9]])
    const s6 = buildHistogramLimitGroups(input({ rangeType: 'S6', chartConfig: [] }))
    expect(s6[0].items.map((i) => i.xAxis)).toEqual([-1, 11])
  })

  it('全空入参不崩：无 chartConfig、无任何限值', () => {
    expect(buildHistogramLimitGroups(input({
      chartConfig: [],
      lowerLimit: null,
      upperLimit: null,
      dataMin: null,
      dataMax: null,
      s3Min: null,
      s3Max: null,
      s4Min: null,
      s4Max: null,
      s6Min: null,
      s6Max: null,
    }))).toEqual([])
  })
})

describe('histogramAxisBounds — bin ∪ RDL ∪ 范围 + padding', () => {
  it('S3 比 RDL 窄：轴仍覆盖 RDL 两端，并留 padding', () => {
    expect(histogramAxisBounds([4, 5, 6], 0.5, 0, 10, { low: 4.5, high: 5.5 }))
      .toEqual({ min: -0.5, max: 10.5 })
  })

  it('范围比 RDL 宽：轴跟着范围扩（RDL 线才不会被裁掉）', () => {
    expect(histogramAxisBounds([4, 5, 6], 1, 0, 10, { low: -5, high: 15 }))
      .toEqual({ min: -6, max: 16 })
  })

  it('bin 比两者都宽：轴不缩，取三者并集', () => {
    expect(histogramAxisBounds([-5, 20], 0, 0, 10, { low: 1, high: 2 })).toEqual({ min: -5, max: 20 })
  })

  it('真实 RDL 入参（[0,10]）：轴覆盖 RDL 两端，并各留一份 padding', () => {
    const pad = 1.5375
    expect(histogramAxisBounds([4, 5, 6], pad, 0, 10, null))
      .toEqual({ min: -pad, max: 10 + pad })
  })

  it('无 RDL / 无范围：与旧公式逐字一致（binCenters 首尾 ± pad）', () => {
    const pad = 1.7175
    const got = histogramAxisBounds([4, 5, 6], pad, null, null, null)!
    expect(got.min).toBe(4 - pad)
    expect(got.max).toBe(6 + pad)
  })

  it('缺值 / NaN 一律不进候选（R4②：NaN 不能把 min 变成 NaN）', () => {
    expect(histogramAxisBounds([4, 5, 6], 0, Number.NaN, null, null)).toEqual({ min: 4, max: 6 })
    expect(histogramAxisBounds([4, 5, 6], 0, null, 10, null)).toEqual({ min: 4, max: 10 })
  })

  it('空 binCenters → null（调用方已早退，不给假轴）', () => {
    expect(histogramAxisBounds([], 1, 0, 10, { low: -2, high: 12 })).toBeNull()
  })
})
