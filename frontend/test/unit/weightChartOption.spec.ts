/**
 * T2（docs/reference/testing-gates.md §2）：`environment: node`、零 DOM、零网络。
 *
 * v2 工作台（2026-12-15）起，图按**测试项**成图：`buildItemOption` 覆盖单组/双组两种模式，
 * `overlayFromKeys` 负责把下钻键还原成叠加系列。旧「每组一张图」的 `buildWeightOption`
 * 与对应 `describe` 块随实现一并删除（旧 DTO 已由 `weightWorkspaceTypes.ts` 取代）。
 *
 * 承重口径（lessons「断言必须承重而不是全绿」）：
 * ① 单组 ≤4：原始线按**原槽位**线型（隐藏槽 0 后 `_2` 仍是 dashed，不顶位）；
 * ② 单组 >4 / 双组：原始线不画，双组恒画两条组均值且各有自己的 flip markLine；
 * ③ 叠加键按 `source_id + 下标` 双重校验（只按下标取会把 `missing:0` 错配成 `A_1`）。
 */
import { describe, expect, it } from 'vitest'
import { buildItemOption, MEAN_DASH } from '../../src/pages/weight/weightChartOption'
import type { ItemBuildOptions, OverlaySeries } from '../../src/pages/weight/weightChartOption'
import {
  groupLabel, isCompareMode, itemCodeMax, maxSeriesCount, seriesKey,
} from '../../src/pages/weight/weightWorkspaceTypes'
import type { WeightItemDto, WeightWorkspaceDocDto } from '../../src/pages/weight/weightWorkspaceTypes'

// 与 frontend/src/utils/echarts-tokens.ts 的 `ECHARTS_COLORS_LIGHT.seriesColors` 逐字同值
// （色板真源在那边、本模块只收调用方传入的数组；spec §6 第 1 条：Python 侧不存色板）。
const COLORS = ['#2563eb', '#047857', '#d97706', '#b91c1c', '#0284c7', '#86198f', '#475569', '#0d9488']
const base = { textColor: '#6b7280', axisLineColor: '#e5e7eb', meanColor: '#4b5563' }

function mkScope(mean: (number | null)[]) {
  const n = mean.map(() => 2)
  return {
    mean,
    stats: { n, mean, std: mean.map(() => 0.1), min: mean, max: mean, missing: mean.map(() => 0) },
    flip: null,
  }
}

function mkItem(overrides: Partial<WeightItemDto> = {}): WeightItemDto {
  const series: WeightItemDto['series'] = [
    { name: 'A_1', display: 'A_1', source_id: 's1', group: 1 as const, values: [0.1, 0.2, 0.3], decimals: 5 },
    { name: 'A_2', display: 'A_2', source_id: 's1', group: 1 as const, values: [0.11, 0.21, 0.31], decimals: 5 },
  ]
  return {
    name: 'A', width: 3, unit: '', flip_hint: null, excluded_chips: [],
    series,
    combined: mkScope([0.105, 0.205, 0.305]),
    groups: { '1': mkScope([0.105, 0.205, 0.305]), '2': mkScope([0.2, 0.3, 0.4]) },
    ...overrides,
  }
}

const ITEM_OPTS: ItemBuildOptions = {
  mode: 'single', showMean: true, showLegend: true, showRawLines: true,
  overlays: [], groupNames: { 1: '', 2: '' },
  colors: COLORS, meanColor: base.meanColor, textColor: base.textColor,
  axisLineColor: base.axisLineColor, titleText: 'A', itemColor: COLORS[0],
}

function flat(o: unknown): any { return o as any }

describe('buildItemOption v2', () => {
  it('single ≤4 keeps raw lines with slot dashes, mean labels, x max from width', () => {
    const item = mkItem()
    const opt = flat(buildItemOption(item, ITEM_OPTS))
    expect(opt.xAxis[0].max).toBe(2)
    const names = opt.series.map((s: any) => s.name)
    expect(names).toEqual(['A_1', 'A_2', 'A_Avg'])
    expect(opt.series[0].lineStyle.type).toBe('solid')
    expect(opt.series[1].lineStyle.type).toBe('dashed')
    const mean = opt.series[2]
    expect(mean.lineStyle.type).toBe(MEAN_DASH)
    expect(mean.label.show).toBe(true)
    expect(mean.data).toEqual([[0, 0.105], [1, 0.205], [2, 0.305]])
  })

  it('hidden slot keeps original line style (no re-slotting)', () => {
    const opt = flat(buildItemOption(mkItem(), { ...ITEM_OPTS, visibleSlots: [1] }))
    const names = opt.series.map((s: any) => s.name)
    expect(names).toEqual(['A_2', 'A_Avg'])
    expect(opt.series[0].lineStyle.type).toBe('dashed')
  })

  it('single >4 (showRawLines=false) draws only mean + overlays', () => {
    const overlays: OverlaySeries[] = [
      { key: 's1:0', name: 'S2-D1', group: 1, values: [0.1, 0.2, null] },
      { key: 's1:1', name: 'S2-D2', group: 1, values: [0.2, 0.1] },
    ]
    const opt = flat(buildItemOption(mkItem(), {
      ...ITEM_OPTS, showRawLines: false, overlays,
    }))
    const names = opt.series.map((s: any) => s.name)
    expect(names).toEqual(['A_Avg', 'S2-D1', 'S2-D2'])
    expect(opt.series[1].showSymbol).toBe(false)
    expect(opt.series[1].lineStyle.type).toBe('solid')
    expect(opt.series[2].lineStyle.type).toBe('dashed')
  })

  it('compare mode draws two group means, Δ tooltip and per-group flip markLine', () => {
    const item = mkItem({
      groups: {
        '1': { ...mkScope([0.1, 0.2, 0.3]),
               flip: { index: 2, kind: 'sign-reset', rising: true, confidence: 0.8 } },
        '2': mkScope([0.2, 0.3, 0.4]),
      },
    })
    const opt = flat(buildItemOption(item, {
      ...ITEM_OPTS, mode: 'compare', showRawLines: false,
      groupNames: { 1: '旧版', 2: '新版' },
    }))
    const names = opt.series.map((s: any) => s.name)
    expect(names).toEqual(['旧版 均值', '新版 均值'])
    expect(opt.series[0].lineStyle.color).toBe(COLORS[0])
    expect(opt.series[1].lineStyle.color).toBe(COLORS[1])
    expect(opt.series[0].markLine.data).toEqual([{ xAxis: 2 }])
    expect(opt.series[0].markLine.label.formatter).toBe('flip@2')
    expect(opt.tooltip.trigger).toBe('axis')
    const html: string = opt.tooltip.formatter([{ value: [1, 0.2] }])
    expect(html).toContain('Δ: 0.1')
  })

  it('legend switch toggles grid.bottom', () => {
    const shown = flat(buildItemOption(mkItem(), ITEM_OPTS))
    const hidden = flat(buildItemOption(mkItem(), { ...ITEM_OPTS, showLegend: false }))
    expect(shown.grid.bottom).toBe(40)
    expect(hidden.grid.bottom).toBe(16)
    expect(hidden.legend.show).toBe(false)
  })
})

describe('overlayFromKeys', () => {
  it('overlayFromKeys resolves by source_id and series index', async () => {
    const { overlayFromKeys } = await import('../../src/pages/weight/weightChartOption')
    const item = mkItem()
    const out = overlayFromKeys(item, ['s1:1', 'missing:0'])
    expect(out.map((o) => o.name)).toEqual(['A_2'])
    expect(out[0].values).toEqual([0.11, 0.21, 0.31])
  })
})

describe('workspace types helpers', () => {
  it('groupLabel trims and falls back', () => {
    expect(groupLabel({ 1: '  旧版 ', 2: '  ' }, 1)).toBe('旧版')
    expect(groupLabel({ 1: '', 2: '' }, 2)).toBe('组2')
  })
  it('isCompareMode requires series in both groups', () => {
    const doc = { items: [mkItem()] } as unknown as WeightWorkspaceDocDto
    expect(isCompareMode(doc)).toBe(false)
    const both = { items: [mkItem({
      series: [
        { name: 'a', display: 'a', source_id: 's1', group: 1, values: [0], decimals: 5 },
        { name: 'b', display: 'b', source_id: 's2', group: 2, values: [0], decimals: 5 },
      ],
    })] } as unknown as WeightWorkspaceDocDto
    expect(isCompareMode(both)).toBe(true)
  })
  it('itemCodeMax and maxSeriesCount and seriesKey', () => {
    expect(itemCodeMax(mkItem({ width: 16 }))).toBe(15)
    const doc = { items: [mkItem()] } as unknown as WeightWorkspaceDocDto
    expect(maxSeriesCount(doc)).toBe(2)
    expect(seriesKey(mkItem().series[1], 1)).toBe('s1:1')
  })
})
