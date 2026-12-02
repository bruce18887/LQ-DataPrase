import { describe, expect, it } from 'vitest'

import {
  DATA_PAD,
  JITTER_SPAN_RATIO,
  LIMIT_PAD,
  jitterForPoint,
  resolveSerialYBounds,
  type SerialPoint,
  type SerialYBoundsInput,
} from '../../src/pages/analysis/composables/serial-axis-range'

/**
 * T2：序列分布 Y 轴范围纯函数。
 * 判据来自 serial-axis-range.ts 头部的不变量——「正常点永不被裁」与
 * 「两对限值（RDL 规格限 + 当前档位范围限）都入框，且各自外侧留 10% 余量」。
 * 浏览器侧只另留接线证明（e2e/analysis/serial-range-lines.spec.ts 与
 * serial-adaptive-range.spec.ts），此处不重复渲染断言。
 *
 * 2026-12-02 B2 需求 5 的口径变更（本文件同步改判据，不是放宽）：
 *  - 旧契约：只有 RDL/CL 档把 `lowerLimit/upperLimit` 并入轴，DR/S3/S4/S6 纯数据自适应
 *    （旧理由「S 档窗口可达数据带宽数十倍，框进来等于空图」已作废——需求改为两线都要可见）。
 *  - 新契约：`originalLower/originalUpper`（RDL，标题徽标同源）与
 *    `rangeLower/rangeUpper`（当前档位，后端 `range_lower/range_upper`）**两对都入框**；
 *    `rangeType` 仅保留为诊断标注，**不参与任何门控**（下面有一条专测钉住）。
 *  - 契约陷阱：RDL 档的 `range_lower/upper` 数值上等于 RDL，但后端不画「范围限」组
 *    ⇒ 本函数只决定轴，不决定有没有线；线由 `marks` 决定，别拿「有 range 字段」当有范围线。
 */

function pts(...values: Array<[number, number]>): SerialPoint[] {
  return values.map(([serial, value]) => [serial, value, 0, 0])
}

function input(over: Partial<SerialYBoundsInput> = {}): SerialYBoundsInput {
  return {
    points: pts([1, 1.0], [2, 1.2], [3, 1.1]),
    fallback: [-1, 11],
    originalLower: 0,
    originalUpper: 10,
    rangeLower: null,
    rangeUpper: null,
    rangeType: 'RDL',
    ...over,
  }
}

/** 边界一律按近似值比：padding 是乘法产物，逐位相等会把测试写成公式复刻 */
function expectBounds(bounds: [number, number], lo: number, hi: number, msg = '') {
  expect(bounds[0], `${msg} 下边界`).toBeCloseTo(lo, 9)
  expect(bounds[1], `${msg} 上边界`).toBeCloseTo(hi, 9)
}

/** 只有 RDL 一对、无范围对时的公共期望（数据带 [4,6] 会被 [-1,11] 完全盖住） */
const RDL_PADDED: [number, number] = [0 - 10 * LIMIT_PAD, 10 + 10 * LIMIT_PAD]

describe('resolveSerialYBounds · RDL 原限入框', () => {
  // 用户截图那组数：限 [0,10]，数据 0.75~10.58（数据带比规格窗还宽）
  it('数据宽于规格窗：下边界由限值窗顶开，LSL 不再压在轴边上', () => {
    const bounds = resolveSerialYBounds(input({ points: pts([1, 0.75], [2, 10.58]) }))
    const dataPad = (10.58 - 0.75) * DATA_PAD
    expectBounds(bounds, -LIMIT_PAD * 10, 10.58 + dataPad)
    expect(0 - bounds[0], 'LSL 外侧余量 = 限宽 10%').toBeCloseTo(1, 9)
  })

  it('数据窄于规格窗（高 CP）：贴到最紧的合规框，两限各留 10% 余量', () => {
    const bounds = resolveSerialYBounds(input({ points: pts([1, 0.95], [2, 1.05]) }))
    expectBounds(bounds, -1, 11)
  })

  it('不变量 1：任一侧数据超出限值窗时都不会被裁', () => {
    const bounds = resolveSerialYBounds(input({ points: pts([1, -50], [2, 300]) }))
    expect(bounds[0]).toBeLessThan(-50)
    expect(bounds[1]).toBeGreaterThan(300)
  })

  it('anchor≠0 的超界点不参与范围（巨大 fail 值不把轴撑开）', () => {
    const points: SerialPoint[] = [[1, 1.0, 0, 0], [2, 1.2, 0, 0], [3, 1e5, 1, 2], [4, -1e5, 1, 3]]
    expectBounds(resolveSerialYBounds(input({ points })), -1, 11)
  })
})

describe('resolveSerialYBounds · 两对限值都入框（B2 需求 5）', () => {
  // 典型形状：RDL [0,10] 比当前档位范围 [4,6] 宽 —— 轴必须按 RDL 撑开，
  // 否则 S3/S4/S6/DR 档的 LSL/USL 会被钳到轴边（旧口径正是如此）。
  it('S3 / DR：RDL [0,10] + 范围 [4,6] → 轴覆盖 [0,10]（不是数据带 [4,6]）', () => {
    for (const rangeType of ['S3', 'DR']) {
      expectBounds(
        resolveSerialYBounds(input({ rangeType, points: pts([1, 4], [2, 6]), rangeLower: 4, rangeUpper: 6 })),
        RDL_PADDED[0], RDL_PADDED[1], rangeType,
      )
    }
  })

  it('范围比 RDL 宽 → 轴覆盖范围（RDL 线也仍在框内）', () => {
    expectBounds(
      resolveSerialYBounds(input({
        rangeType: 'S6',
        points: pts([1, 4], [2, 6]),
        originalLower: 4, originalUpper: 6,
        rangeLower: 0, rangeUpper: 10,
      })),
      -1, 11,
    )
  })

  it('两对互不包含：各留自己的 10% 余量（不是取最宽窗的 10%）', () => {
    const bounds = resolveSerialYBounds(input({
      rangeType: 'DR',
      points: pts([1, 4], [2, 6]),
      originalLower: 0, originalUpper: 10, // 自身画框 [-1, 11]
      rangeLower: 20, rangeUpper: 30,      // 自身画框 [19, 31]
    }))
    expectBounds(bounds, -1, 31)
    expect(0 - bounds[0], 'RDL 下侧余量按 RDL 窗宽 10%').toBeCloseTo(1, 9)
    expect(bounds[1] - 30, '范围上侧余量按范围窗宽 10%').toBeCloseTo(1, 9)
  })

  it('CL：自定义范围可以单侧更宽，RDL 另一侧仍保住自己的余量', () => {
    expectBounds(
      resolveSerialYBounds(input({
        rangeType: 'CL',
        points: pts([1, 0], [2, 4]),
        originalLower: 0, originalUpper: 10,
        rangeLower: -3, rangeUpper: 4, // 自身画框 [-3.7, 4.7]
      })),
      -3.7, 11,
    )
  })

  it('rangeType 不参与门控：同一对限值在任何档位下结果一致', () => {
    const base = {
      points: pts([1, 4], [2, 6]),
      originalLower: 0, originalUpper: 10,
      rangeLower: 4, rangeUpper: 6,
    }
    for (const rangeType of ['RDL', 'DR', 'CL', 'S3', 'S4', 'S6', '', undefined]) {
      expectBounds(
        resolveSerialYBounds(input({ ...base, rangeType })),
        RDL_PADDED[0], RDL_PADDED[1], String(rangeType),
      )
    }
  })

  it('范围对缺失/单边/零宽/NaN：只忽略该对，RDL 仍入框', () => {
    const wide = { points: pts([1, 4], [2, 6]) }
    for (const bad of [
      { rangeLower: null }, { rangeUpper: null }, { rangeLower: undefined, rangeUpper: undefined },
      { rangeLower: 5, rangeUpper: 5 }, { rangeLower: NaN }, { rangeLower: 6, rangeUpper: 4 },
    ]) {
      expectBounds(resolveSerialYBounds(input({ ...wide, ...bad })), -1, 11, JSON.stringify(bad))
    }
  })

  it('RDL 对缺失/单边/零宽/NaN：只忽略该对，范围仍入框（含 CL 单边不画幻影线的形态）', () => {
    const wide = { points: pts([1, 4], [2, 6]), rangeLower: 0, rangeUpper: 10 }
    for (const bad of [
      { originalLower: null }, { originalUpper: null },
      { originalLower: 5, originalUpper: 5 }, { originalLower: NaN }, { originalLower: 6, originalUpper: 4 },
    ]) {
      expectBounds(resolveSerialYBounds(input({ ...wide, ...bad })), -1, 11, JSON.stringify(bad))
    }
  })

  it('两对全缺：退化为纯数据自适应（旧行为保留给无规格限的文件）', () => {
    const wide = { points: pts([1, 4], [2, 6]), originalLower: null, originalUpper: null }
    const dataOnly: [number, number] = [4 - (6 - 4) * DATA_PAD, 6 + (6 - 4) * DATA_PAD]
    expectBounds(resolveSerialYBounds(input(wide)), dataOnly[0], dataOnly[1])
  })
})

describe('resolveSerialYBounds · 退化与兜底', () => {
  it('单值/全等列用 |v|·5% 撑开，零值列靠 1e-9 保证非零宽', () => {
    // 无规格限的文件才走纯数据自适应（有 RDL 时轴本就盖住它）
    const noLimits = { originalLower: null, originalUpper: null }
    const flat = resolveSerialYBounds(input({ ...noLimits, points: pts([1, 8], [2, 8]) }))
    expectBounds(flat, 7.6, 8.4)
    expectBounds(resolveSerialYBounds(input({ ...noLimits, points: pts([1, 0]) })), -1e-9, 1e-9)
  })

  it('本 lane 无可绘制点：回退后端范围，但仍保证限值窗余量', () => {
    expectBounds(resolveSerialYBounds(input({ points: [[1, null, 1, 1]] })), -1, 11)
    // 后端连限值都给不出（无规格限参数走 null，SerialChart 原样透传）→ 由限值窗单独撑起
    const noFallback = input({
      points: [], fallback: [null, null] as unknown as [number, number],
      rangeLower: 4, rangeUpper: 6,
    })
    expectBounds(resolveSerialYBounds(noFallback), -1, 11)
  })

  it('非数值 value（bool/str 漏网）被跳过而不是炸范围', () => {
    const points: SerialPoint[] = [[1, '1.5', 0, 0], [2, 4, 0, 0], [3, 6, 0, 0]]
    const got = resolveSerialYBounds(input({ originalLower: null, originalUpper: null, points }))
    expectBounds(got, 4 - (6 - 4) * DATA_PAD, 6 + (6 - 4) * DATA_PAD)
  })
})

describe('resolveSerialYBounds · 异常值处理档优先且不受入框影响', () => {
  const outlierInfo = { has_outliers: true, lower_bound: 2, upper_bound: 8 }

  it('clip / exclude：用 IQR 栅栏 ±10%，两对限值都不叠加（含远宽于栅栏的范围对）', () => {
    for (const mode of ['clip', 'exclude'] as const) {
      expectBounds(
        resolveSerialYBounds(input({
          outlierHandling: mode, outlierInfo,
          rangeLower: -1000, rangeUpper: 1000,
        })),
        1.4, 8.6, mode,
      )
    }
  })

  it('off / 无异常值 / 栅栏零宽：回到常规路径（两对入框）', () => {
    expectBounds(resolveSerialYBounds(input({ outlierHandling: 'off', outlierInfo })), -1, 11)
    expectBounds(
      resolveSerialYBounds(input({ outlierHandling: 'clip', outlierInfo: { has_outliers: false } })),
      -1, 11,
    )
    expectBounds(
      resolveSerialYBounds(input({ outlierHandling: 'clip', outlierInfo: { has_outliers: true, lower_bound: 5, upper_bound: 5 } })),
      -1, 11,
    )
  })
})

describe('jitterForPoint · 纵向抖动', () => {
  const SPAN = 12.3664

  it('关闭时恒为 0（默认档必须逐字节等于不抖）', () => {
    for (let i = 0; i < 50; i++) {
      expect(jitterForPoint(i, 0, 1.25, SPAN, false)).toBe(0)
    }
  })

  it('确定性：同一轴位置重复求值一字不差（重绘/缩放/切参数不许让点跳）', () => {
    const first = Array.from({ length: 40 }, (_, i) => jitterForPoint(i, 0, 1.25, SPAN, true))
    const again = Array.from({ length: 40 }, (_, i) => jitterForPoint(i, 0, 1.25, SPAN, true))
    expect(first).toEqual(again)
    expect(new Set(first).size, '40 个点应散布在多个偏移上，而不是全挤一处').toBeGreaterThan(20)
    expect(Math.min(...first), '散布要有正负两侧').toBeLessThan(0)
    expect(Math.max(...first)).toBeGreaterThan(0)
  })

  it('幅度受 |span|×3% 约束', () => {
    for (let i = 0; i < 200; i++) {
      expect(Math.abs(jitterForPoint(i, 0, 1.25, SPAN, true)))
        .toBeLessThanOrEqual(SPAN * JITTER_SPAN_RATIO + 1e-12)
    }
  })

  it('只有 anchor==0 参与：无值/超界点仍贴在原位（贴边点抖开会被读成一个具体刻度）', () => {
    for (const anchor of [1, 2, 3]) {
      expect(jitterForPoint(7, anchor, 1.25, SPAN, true), `anchor=${anchor}`).toBe(0)
    }
  })

  it('值非数值 / 跨度非正 / 跨度 NaN：一律不抖', () => {
    expect(jitterForPoint(7, 0, null, SPAN, true)).toBe(0)
    expect(jitterForPoint(7, 0, '1.25', SPAN, true)).toBe(0)
    expect(jitterForPoint(7, 0, 1.25, 0, true)).toBe(0)
    expect(jitterForPoint(7, 0, 1.25, Number.NaN, true)).toBe(0)
  })

  it('字符串序列号：同串稳定、不同串散布', () => {
    expect(jitterForPoint('A0012', 0, 1.25, SPAN, true))
      .toBe(jitterForPoint('A0012', 0, 1.25, SPAN, true))
    const many = ['A1', 'A2', 'A3', 'B1', 'B2', 'C7', 'D9'].map(
      (s) => jitterForPoint(s, 0, 1.25, SPAN, true))
    expect(new Set(many).size).toBeGreaterThan(4)
  })

  /**
   * 承重不变量：抖完仍落在本 lane 可见范围内。
   * 最坏位置是数据极值点——它离边界只剩数据自适应那 8% padding，
   * 而抖动上界是可见跨度的 3%，可见跨度 ≥ 数据跨度 ⇒ 3% < 8%，不该越界。
   * 限值入框只做并集扩张，不会收回这 8% ⇒ 四种形状各测一遍
   * （RDL+范围都入框 / 数据远宽于限值 / 高 CP 窄数据带 / 单值退化）。
   */
  it('抖动后不被裁出可见范围：取数据极值点验算', () => {
    const cases: Array<{ name: string; bounds: [number, number]; extremes: number[] }> = [
      { name: 'RDL 限值入框', bounds: resolveSerialYBounds(input({ points: pts([1, 0.75], [2, 10.58]) })), extremes: [0.75, 10.58] },
      { name: '范围比 RDL 宽', bounds: resolveSerialYBounds(input({ rangeType: 'S3', points: pts([1, 0.5], [2, 9.5]), rangeLower: -20, rangeUpper: 30 })), extremes: [0.5, 9.5] },
      { name: '数据远宽于限值', bounds: resolveSerialYBounds(input({ points: pts([1, -50], [2, 300]) })), extremes: [-50, 300] },
      { name: '高 CP 窄数据带', bounds: resolveSerialYBounds(input({ points: pts([1, 0.95], [2, 1.05]) })), extremes: [0.95, 1.05] },
      { name: '单值退化', bounds: resolveSerialYBounds(input({ originalLower: null, originalUpper: null, points: pts([1, 8]) })), extremes: [8] },
    ]
    for (const c of cases) {
      const span = c.bounds[1] - c.bounds[0]
      for (const v of c.extremes) {
        for (let i = 0; i < 300; i++) {
          const y = v + jitterForPoint(i, 0, v, span, true)
          expect(y, `${c.name} 值 ${v} 抖到 ${y} 越出 [${c.bounds}]`).toBeGreaterThanOrEqual(c.bounds[0])
          expect(y, `${c.name} 值 ${v} 抖到 ${y} 越出 [${c.bounds}]`).toBeLessThanOrEqual(c.bounds[1])
        }
      }
    }
  })
})
