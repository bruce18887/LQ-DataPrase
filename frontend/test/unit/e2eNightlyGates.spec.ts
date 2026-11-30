// frontend/test/unit/e2eNightlyGates.spec.ts
// 并行时代的退化判据。基准全是实测数：N=4 干净轮 6.2min / 单价 3.10s / 效率 3.04（串行 19.7min / 2.89s）。
import { describe, expect, it } from 'vitest'
import { THRESHOLDS, blockingReds, evaluateGates, flakeTotal, gateBreaches } from '../../e2e/helpers/nightly-gates.mjs'

const clean = {
  specs: 384, wallMs: 6.2 * 60_000, perSpecMs: 3_100, efficiency: 3.04,
  stats: { unexpected: 0, flaky: 0 },
}

/**
 * 2026-11-30 标定 `specs` 时实测的套件计划数（不是阈值，是**标定依据**，改 ceiling 要连着改它）：
 * 仓库根 `node scripts/e2e_pool.mjs --slots=2 --dry-run` → 「文件 131 · 计划用例 651」；
 * 同一数取自 frontend/ 下 `npx playwright test --list --reporter=json`（`pool-core.listPlan` 口径，
 * 扣掉 fixtures/ 的 2 条 setup）。
 */
const PLAN_MEASURED = 651

describe('阈值就是实测标定', () => {
  it('墙钟 15min，单价 4.5s，用例 720，flake 8，效率下限 0.7N', () => {
    expect(THRESHOLDS.wallMs).toBe(15 * 60_000)
    expect(THRESHOLDS.perSpecMs).toBe(4_500)
    expect(THRESHOLDS.specs).toBe(720)
    // 2026-11-30 抬到 8（C1，依据引用修完 A/B 后的实测轮）：基线 c8302689 与
    // 同日收口轮两轮 flake 都是 6 —— 基线=flaky 3 + 负载抖动 3；A/B 修复后的
    // 收口轮=flaky 1 + 负载抖动 5（多出 analysis/chart-filter-switches 与
    // analysis/serial-subset-panel 两条，随负载漂移）。三个反复出现的抖动文件：
    // exports/exports.spec.ts、exports/grouped-export.spec.ts、settings/settings.spec.ts。
    // 8 = 实测 6 + 2 余量；回退条件见 nightly-gates.mjs 的注释（那三个文件治掉 ⇒ 回压 6）。
    expect(THRESHOLDS.flakes).toBe(8)
    expect(THRESHOLDS.efficiencyFloorFactor).toBe(0.7)
  })
})

describe('evaluateGates', () => {
  it('干净轮不拦', () => { expect(evaluateGates(clean, 4)).toEqual([]) })

  it('墙钟超 15min 拦（挂死与目标同一条）', () => {
    expect(evaluateGates({ ...clean, wallMs: 16 * 60_000 }, 4).join()).toMatch(/墙钟/)
  })

  it('效率低于 0.7N 拦：这是「并行在空转」的唯一硬信号', () => {
    expect(evaluateGates({ ...clean, efficiency: 2.0 }, 4).join()).toMatch(/效率/)
    expect(evaluateGates({ ...clean, efficiency: 2.81 }, 4)).toEqual([])
  })

  it('有重跑的轮不判效率：失败 attempt 吃墙钟却不进分子（实测 D 2.73 / E 2.34 均由 2 个红文件造成）', () => {
    // 这两条就是 2026-10-15 那两轮的原值，当时照 0.7×4=2.8 判会双双报「并行在空转」。
    const roundD = { ...clean, wallMs: 7.2 * 60_000, efficiency: 2.73,
      stats: { unexpected: 2, flaky: 1 },
      recheck: { redFiles: ['analysis/histogram-fail-bins.spec.ts', 'exports/html-report.spec.ts'],
        confirmed: [], loadFlakes: ['analysis/histogram-fail-bins.spec.ts', 'exports/html-report.spec.ts'],
        unresolved: [], countsBlock: false } }
    const roundE = { ...roundD, wallMs: 8.0 * 60_000, efficiency: 2.34,
      stats: { unexpected: 2, flaky: THRESHOLDS.flakes } }
    expect(evaluateGates(roundD, 4)).toEqual([])
    // E 轮不报「效率」，但 flake 仍按老账拦。原始 E 轮是 flaky 4 + 2 个判为抖动的
    // 文件 = 6 > 5（2026-10-15 原值）；夹具改为从 THRESHOLDS 派生（阈值 + 2 > 阈值），
    // 否则下次调阈值时这条断言会静默失牙（C3，2026-11-30）。
    const eFlakes = THRESHOLDS.flakes + 2
    expect(evaluateGates(roundE, 4).join())
      .toMatch(new RegExp(`flake ${eFlakes} > ${THRESHOLDS.flakes}`))
    expect(evaluateGates(roundE, 4).join()).not.toMatch(/效率/)
    expect(flakeTotal(roundE)).toBe(eFlakes)
    // 零红轮照旧严判 —— 放宽的是适用条件，不是阈值
    expect(evaluateGates({ ...clean, efficiency: 2.34 }, 4).join()).toMatch(/效率/)
  })

  it('单价阈值随并发放宽，不会把争用误报成退化（实测 3.01~3.90s）', () => {
    expect(evaluateGates({ ...clean, perSpecMs: 3_900 }, 4)).toEqual([])
    expect(evaluateGates({ ...clean, perSpecMs: 4_600 }, 4).join()).toMatch(/单价/)
  })

  it('崩池轮什么都不判：verdict=VOID(infra) 时指标不可信，交给人重跑', () => {
    const voided = { ...clean, verdict: 'VOID (infra)', infraSlots: [1, 3], stats: { unexpected: 155, flaky: 0 } }
    expect(evaluateGates(voided, 4)).toEqual([])
    expect(blockingReds(voided)).toEqual({ count: null, voided: true, confirmed: 0, unresolved: 0 })
  })

  it('有复跑判级时：负载抖动不拦门禁，真红与"没验成"才拦', () => {
    const withRecheck = {
      ...clean, stats: { unexpected: 3, flaky: 0 },
      recheck: { confirmed: ['a.spec.ts'], loadFlakes: ['b.spec.ts', 'c.spec.ts'], unresolved: [], countsBlock: true },
    }
    expect(blockingReds(withRecheck)).toEqual({ count: 1, voided: false, confirmed: 1, unresolved: 0 })
    expect(evaluateGates(withRecheck, 4).join()).toMatch(/真红 1/)
    expect(flakeTotal(withRecheck)).toBe(2)            // flaky 0 + 负载抖动 2
  })

  it('复跑后全绿的一轮：flake 记账但门禁放行', () => {
    const r = {
      ...clean, stats: { unexpected: 2, flaky: 0 },
      recheck: { confirmed: [], loadFlakes: ['x.spec.ts', 'y.spec.ts'], unresolved: [], countsBlock: false },
    }
    expect(evaluateGates(r, 4)).toEqual([])
    expect(flakeTotal(r)).toBe(2)
  })

  it('负载抖动累计超过 flake 阈值仍然拦 —— 抖动变多不是可以无限吞的', () => {
    const n = THRESHOLDS.flakes + 1
    const r = {
      ...clean, stats: { unexpected: n, flaky: 0 },
      recheck: { confirmed: [], loadFlakes: Array.from({ length: n }, (_, i) => String(i)),
        unresolved: [], countsBlock: false },
    }
    expect(evaluateGates(r, 4).join())
      .toMatch(new RegExp(`flake ${n} > ${THRESHOLDS.flakes}`))
  })

  it('没有复跑结果时退回原始 unexpected 计数（不给"没跑复跑"留后门）', () => {
    expect(blockingReds({ ...clean, stats: { unexpected: 2, flaky: 0 } })).toEqual({ count: 2, voided: false, confirmed: 2, unresolved: 0 })
  })

  it('旧的串行产物没有 efficiency 字段 —— 缺字段不等于违规，不许误报效率', () => {
    const legacy = { specs: 384, wallMs: 8 * 60_000, perSpecMs: 2_890, stats: { unexpected: 0, flaky: 0 } }
    expect(evaluateGates(legacy, 1)).toEqual([])
    // 而墙钟本身照样管：串行 19.7min 在新阈值下就是超目标，该报
    expect(evaluateGates({ ...legacy, wallMs: 19.7 * 60_000 }, 1).join()).toMatch(/墙钟/)
  })

  it('用例数超上限单独报（套件变大是另一件事）', () => {
    expect(evaluateGates({ ...clean, specs: THRESHOLDS.specs + 1 }, 4).join()).toMatch(/用例数/)
  })

  it('用例 ceiling 的生效边界：实测计划数不撞、ceiling+1 才撞（2026-11-30 660 → 720 重标定）', () => {
    // 旧 ceiling 660 照 2026-11-28 的 614 例 +~8% 定，剩 9 例余量；1.0 整改批还要在 ~20 个任务里
    // 继续加 T3 断言 ⇒ 撞到 ceiling 报的是「套件变大」这条假退化，不是产品变慢。
    // 反向门：ceiling 被改回 660 以下时，今天这一轮（651 例）会被判成退化 ⇒ 前两条断言先红。
    expect(PLAN_MEASURED).toBeLessThan(THRESHOLDS.specs)
    expect(evaluateGates({ ...clean, specs: PLAN_MEASURED }, 4)).toEqual([])
    expect(evaluateGates({ ...clean, specs: PLAN_MEASURED + 1 }, 4)).toEqual([])
    expect(evaluateGates({ ...clean, specs: THRESHOLDS.specs }, 4)).toEqual([])
    expect(evaluateGates({ ...clean, specs: THRESHOLDS.specs + 1 }, 4).join())
      .toMatch(new RegExp(`用例数 ${THRESHOLDS.specs + 1} > ${THRESHOLDS.specs}`))
  })
})

describe('硬门槛与趋势告警', () => {
  it('墙钟 / 用例数 / flake / 真红是硬门槛', () => {
    expect(gateBreaches({ ...clean, wallMs: 16 * 60_000 }, 4)
      .find((b) => b.key === 'wall')?.hard).toBe(true)
    expect(gateBreaches({ ...clean, specs: THRESHOLDS.specs + 1 }, 4)
      .find((b) => b.key === 'specs')?.hard).toBe(true)
    expect(gateBreaches({ ...clean, stats: { unexpected: 0, flaky: THRESHOLDS.flakes + 1 } }, 4)
      .find((b) => b.key === 'flakes')?.hard).toBe(true)
    expect(gateBreaches({ ...clean, stats: { unexpected: 1, flaky: 0 } }, 4)
      .find((b) => b.key === 'red')?.hard).toBe(true)
  })

  it('单价与效率只是趋势告警，不拦退出码', () => {
    const price = gateBreaches({ ...clean, perSpecMs: 4_600 }, 4)
    expect(price.length).toBeGreaterThan(0)          // 先断存在性，否则删掉分支后 every 也会空过
    expect(price.every((b) => b.hard === false)).toBe(true)
    const eff = gateBreaches({ ...clean, efficiency: 2.0 }, 4)
    expect(eff.length).toBeGreaterThan(0)
    expect(eff.every((b) => b.hard === false)).toBe(true)
  })

  it('1/2 slot 的合法全量：墙钟超阈只告警，硬判要求 ≥4 slot', () => {
    // 612 例单槽串行 ≈35min、两槽 ≈18min，都是合法跑法；旧口径会把并行度判成产品退化。
    for (const slots of [1, 2]) {
      const wall = gateBreaches({ ...clean, wallMs: 40 * 60_000 }, slots)
        .find((b) => b.key === 'wall')
      expect(wall?.hard, `${slots} slot`).toBe(false)
      expect(wall?.message).toMatch(/≥4 slot 硬判/)
    }
    // 4 slot 全量才是硬判档
    expect(gateBreaches({ ...clean, wallMs: 16 * 60_000 }, 4)
      .find((b) => b.key === 'wall')?.hard).toBe(true)
  })
})
