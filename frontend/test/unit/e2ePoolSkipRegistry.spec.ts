// frontend/test/unit/e2ePoolSkipRegistry.spec.ts
// GATE-1 收尾（2026-11-30 代码质量复核四条）：skip 台账的**校验**与**对账**、0 计划轮的**拒起**、
// 以及「壳确实调了这些判据」的接线。判据一律住在 frontend/e2e/helpers/pool-core.mjs（纯函数），
// 本文件不开浏览器、不起 slot、不跑 Playwright —— 只有末尾那组是源码级接线断言（同 e2eNightlyOrchestration 的取法）。
// 为什么单开一份：e2ePoolCore.spec.ts 已 549 行，加进来就破 600 行闸（test/unit/lineLimit.spec.ts 按 git ls-files 数）。
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import {
  collectedSkips, planGuard, poolExitCode, poolGateOutcome, roundVerdict,
  skipRegistryReport, validateSkipRegistry,
} from '../../e2e/helpers/pool-core.mjs'

const REPO = new URL('../../../', import.meta.url)
const SHELL = readFileSync(new URL('scripts/e2e_pool.mjs', REPO), 'utf8')
/**
 * main() 的正文。**接线顺序只能在这段里比**：`manifests.forEach(prepareSlot)` 在 `runRecheck()`
 * 里也出现一次（且排在 main 之前），拿整份源码的 indexOf 会比到那个函数定义上去，索引关系是假的。
 */
const MAIN = SHELL.slice(SHELL.indexOf('async function main()'), SHELL.lastIndexOf('main().then('))
const PROBE_SPEC = readFileSync(new URL('frontend/e2e/data/renderer-memory.spec.ts', REPO), 'utf8')
const REGISTRY: Array<{ file: string; title: string }> = JSON.parse(
  readFileSync(new URL('frontend/e2e/helpers/expected-skips.json', REPO), 'utf8'))

describe('validateSkipRegistry（skip 台账的形状契约 · F1/F4b）', () => {
  it('合法条目 ⇒ file::title 键集合（对账只认这一种键）', () => {
    const keys = validateSkipRegistry([
      { file: 'data/x.spec.ts', title: '@p2 一条' },
      { file: 'data/x.spec.ts', title: '@p2 另一条' },
    ])
    expect([...keys]).toEqual(['data/x.spec.ts::@p2 一条', 'data/x.spec.ts::@p2 另一条'])
  })
  it('缺 title / 空串 / 非字符串都当场抛 —— 旧实现会拼出 `undefined::undefined`，那条豁免永远对不上却看不出来', () => {
    expect(() => validateSkipRegistry([{ file: 'a.spec.ts' }])).toThrow(/非空字符串/)
    expect(() => validateSkipRegistry([{ title: 't' }])).toThrow(/非空字符串/)
    expect(() => validateSkipRegistry([{ file: 'a.spec.ts', title: '   ' }])).toThrow(/非空字符串/)
    expect(() => validateSkipRegistry([{ file: 'a.spec.ts', title: 42 }])).toThrow(/非空字符串/)
  })
  it('顶层不是数组、条目不是对象 ⇒ 抛（坏 JSON 不许被当成空台账静默放过）', () => {
    expect(() => validateSkipRegistry({ skips: [] })).toThrow(/数组/)
    expect(() => validateSkipRegistry(null)).toThrow(/数组/)
    expect(() => validateSkipRegistry(['data/x.spec.ts::t'])).toThrow(/不是对象/)
    expect(() => validateSkipRegistry([null])).toThrow(/不是对象/)
  })
  it('含通配/方括号字符的条目 ⇒ 抛：对账是精确匹配，`analysis/*` 只会给人一种「整目录已豁免」的假安全感', () => {
    for (const bad of ['analysis/*', 'analysis/?.spec.ts', 'analysis/[ab].spec.ts']) {
      expect(() => validateSkipRegistry([{ file: bad, title: 't' }]), bad).toThrow(/通配/)
    }
    expect(() => validateSkipRegistry([{ file: 'a.spec.ts', title: '@p2 *' }])).toThrow(/通配/)
  })
  it('真实的 expected-skips.json 过校验，且每条 file 在 frontend/e2e/ 下真实存在（删掉的 spec 不许把豁免留着）', () => {
    const keys = validateSkipRegistry(REGISTRY)
    expect(keys.size, '台账里有重复条目').toBe(REGISTRY.length)
    for (const e of REGISTRY) {
      expect(existsSync(new URL(`frontend/e2e/${e.file}`, REPO)), `台账指向不存在的 spec：${e.file}`).toBe(true)
    }
  })
})

describe('collectedSkips（运行期 JSON 的 skip 折叠 · F4c）', () => {
  const t = (projectId: string, status: string) => ({ projectId, results: [{ status }] })
  // 形状复刻轮 013950-61200 的 slot JSON（业务 project = Edge / P0 / P1，setup project 走 fixtures/）
  const json = {
    suites: [
      { title: 'fixtures', specs: [{ title: 'authenticate as admin', file: 'fixtures/auth.setup.ts', tests: [t('setup', 'passed')] }] },
      { title: 'data', specs: [
        { title: 'skipped one', file: 'data/x.spec.ts', tests: [t('Edge', 'skipped')] },
        { title: 'passed one', file: 'data/y.spec.ts', tests: [t('Edge', 'passed')] },
        // 同一条用例命中两个业务 project：Playwright 的 stats.skipped 按 test 计数 ⇒ 这里也按 test 计
        { title: 'dual', file: 'data/z.spec.ts', tests: [t('P0', 'skipped'), t('P1', 'skipped')] },
      ] },
    ],
    stats: { expected: 1, unexpected: 0, flaky: 0, skipped: 3 },
  }
  it('收集条数与 Playwright 自己的 stats.skipped 相等（真实轮实测 21 == 21；漂移 = 台账口径与 reporter 分桶不再同单位）', () => {
    const skips = collectedSkips(json)
    expect(skips.length).toBe(json.stats.skipped)
    expect(skips).toEqual([
      { file: 'data/x.spec.ts', title: 'skipped one' },
      { file: 'data/z.spec.ts', title: 'dual' },
      { file: 'data/z.spec.ts', title: 'dual' },
    ])
  })
  it('纯 setup project 的 skip 不进台账（与 statsOf 的 realTests 同口径），代价是这一条会让 collected < stats.skipped', () => {
    const withSetupSkip = {
      suites: [{ title: 'fixtures', specs: [{ title: 'authenticate as admin', file: 'fixtures/auth.setup.ts', tests: [t('setup', 'skipped')] }] }],
      stats: { skipped: 1 },
    }
    expect(collectedSkips(withSetupSkip)).toEqual([])
    expect(collectedSkips({})).toEqual([])
    expect(collectedSkips(null)).toEqual([])
  })
})

describe('skipRegistryReport（对账判据 · F4）', () => {
  it('前缀条目不放行：台账写 `@p2 表头筛选`、实际 skip `@p2 表头筛选-产品下拉…` ⇒ 两头都要报', () => {
    const allowed = validateSkipRegistry([{ file: 'data/x.spec.ts', title: '@p2 表头筛选' }])
    const r = skipRegistryReport([{ file: 'data/x.spec.ts', title: '@p2 表头筛选-产品下拉：请求带 product_code' }], allowed)
    expect(r.unexplained).toEqual(['data/x.spec.ts::@p2 表头筛选-产品下拉：请求带 product_code'])
    expect(r.unused).toEqual(['data/x.spec.ts::@p2 表头筛选'])
  })
  it('通配键（绕过校验硬塞进 Set 时）同样匹配不上 —— 精确匹配没有第二种解释', () => {
    const allowed = new Set(['analysis/*::t', 'analysis/toolbar-sticky.spec.ts::数据筛选行不冻结：滚到底后滚出视口（与冻结行分离）'])
    const r = skipRegistryReport([
      { file: 'analysis/anything.spec.ts', title: 't' },
      { file: 'analysis/toolbar-sticky.spec.ts', title: '数据筛选行不冻结：滚到底后滚出视口（与冻结行分离）' },
    ], allowed)
    expect(r.unexplained).toEqual(['analysis/anything.spec.ts::t'])
    expect(r.unused).toEqual(['analysis/*::t'])
  })
  it('未登记的 skip 与陈旧的登记同时报出来（镜像真实轮 013950-61200 的复跑：21 条全已登记、台账剩 1 条未命中）', () => {
    // 复跑取法：按 statsOf 的同构走法读 C:\lqdp-e2e\slots\013950-61200\slot*.results.json（收集 21 == stats.skipped 21，
    // 未登记 0 条；台账 22 条里只有 data/file-list-sort-filter.spec.ts 那一条本轮没 skip）。这里用同一形状的最小夹具。
    const allowed = validateSkipRegistry(REGISTRY)
    const reported = REGISTRY.filter((e) => e.file !== 'data/file-list-sort-filter.spec.ts')
      .concat([{ file: 'new/unregistered.spec.ts', title: '刚冒出来的 skip' }])
      .map((e) => ({ file: e.file, title: e.title }))
    const r = skipRegistryReport(reported, allowed)
    expect(r.unexplained).toEqual(['new/unregistered.spec.ts::刚冒出来的 skip'])
    expect(r.unused).toEqual(['data/file-list-sort-filter.spec.ts::@p2 表头筛选-产品下拉：请求带 product_code，列表只剩该产品'])
  })
  it('同一条用例命中两个 project ⇒ unexplained 去重成 1 条（同一个问题不吹成两个）', () => {
    const r = skipRegistryReport([
      { file: 'a.spec.ts', title: 't' }, { file: 'a.spec.ts', title: 't' },
    ], new Set())
    expect(r.unexplained).toEqual(['a.spec.ts::t'])
    expect(r.unused).toEqual([])
  })
  it('干净台账：两头都空；空输入不炸', () => {
    const allowed = validateSkipRegistry([{ file: 'a.spec.ts', title: 't' }])
    expect(skipRegistryReport([{ file: 'a.spec.ts', title: 't' }], allowed))
      .toMatchObject({ unexplained: [], unused: [] })
    expect(skipRegistryReport([], new Set())).toEqual({ unexplained: [], unused: [], drift: null })
  })
  it('drift = 收集条数 − Playwright stats.skipped（真实轮 21−21=0；setup 被 skip 那种漂移要能被看见）', () => {
    const allowed = validateSkipRegistry([{ file: 'a.spec.ts', title: 't' }])
    expect(skipRegistryReport([{ file: 'a.spec.ts', title: 't' }], allowed, { statsSkipped: 1 }).drift).toBe(0)
    expect(skipRegistryReport([{ file: 'a.spec.ts', title: 't' }], allowed, { statsSkipped: 3 }).drift).toBe(-2)
    expect(skipRegistryReport([{ file: 'a.spec.ts', title: 't' }], allowed).drift).toBeNull()
  })
})

describe('planGuard（0 计划轮拒起 slot · F2）', () => {
  const files = ['data/x.spec.ts', 'data/y.spec.ts']
  it('全量真实轮 --list 数出 0 条业务用例 ⇒ 拒起（旧条件 `&& runFiles.length` 正是在这里被跳过）', () => {
    expect(planGuard({ dryRun: false, plannedSpecs: 0, files: [], runFiles: [] })).toMatch(/0 条计划用例/)
  })
  it('plannedSpecs 缺失（没有 list 产物）⇒ 同样拒起：没有对账基准的轮子等于什么都没测', () => {
    expect(planGuard({ dryRun: false, plannedSpecs: null, files, runFiles: files })).toMatch(/没有 list 计划产物/)
  })
  it('收窄真跑（--files= 的文件表与产物脱节）⇒ 拒起，既有行为不变', () => {
    expect(planGuard({ dryRun: false, plannedSpecs: 0, files, runFiles: files })).toMatch(/0 条计划用例/)
  })
  it('--dry-run 一律放行（0 计划、空文件表也放行）：自证命令 `--slots=2 --dry-run` 不许因这道闸新增失败', () => {
    expect(planGuard({ dryRun: true, plannedSpecs: 0, files: [], runFiles: [] })).toBeNull()
    expect(planGuard({ dryRun: true, plannedSpecs: null, files, runFiles: files })).toBeNull()
  })
  it('正常计划 ⇒ 放行', () => {
    expect(planGuard({ dryRun: false, plannedSpecs: 649, files, runFiles: files })).toBeNull()
  })
  it('为什么必须拦在起 slot 之前：0 slot 的那条链条每一环都判绿（复核给的退化链，逐环钉住）', () => {
    // buckets=[] ⇒ perSlot=[] ⇒ roundVerdict([])=MEASURED ⇒ 0 slot 什么都 breaches 不到 ⇒
    // poolExitCode 三臂全不触发（unexplained=[]、0<0 假、codes=[]、unexpected=0）⇒ 退 0。
    expect(roundVerdict([])).toEqual({ verdict: 'MEASURED', infraSlots: [] })
    const zero = { specs: 0, wallMs: 0, perSpecMs: 0, efficiency: 0, stats: { expected: 0, unexpected: 0, flaky: 0, skipped: 0 } }
    expect(poolGateOutcome(zero, 0, { fullRun: true }).exitCode).toBe(0)
    expect(poolExitCode({
      verdict: 'MEASURED', recheck: null, gate: { exitCode: 0 }, codes: [], unexpected: 0,
      unexplainedCodes: [], plannedSpecs: 0, executedSpecs: 0, unexplainedSkips: 0,
    })).toBe(0)
  })
})

describe('壳的接线（scripts/e2e_pool.mjs 源码级）', () => {
  /** 找不到就当场报「那条接线被删了」，而不是让下面的索引比较拿 -1 蒙混过关 */
  const idx = (needle: string) => {
    const i = MAIN.indexOf(needle)
    expect(i, `main() 里找不到「${needle}」⇒ 对应的接线被删了`).toBeGreaterThan(-1)
    return i
  }
  it('台账读取函数存在，且 main() 在 plan 阶段调用它：早于 dry-run 早退，更早于任何 slot 起进程', () => {
    expect(SHELL, 'readSkipRegistry 这个把解析与校验包起来的壳函数没了').toMatch(/function readSkipRegistry\(\)/)
    const load = idx('= readSkipRegistry()')
    expect(load, '坏台账要在起 slot 前就拒（跑完 11–25min 才抛会丢整轮证据，latest/ 留着上一轮，夜跑只能报「无 merged.json 产物」）')
      .toBeLessThan(idx('manifests.forEach(prepareSlot)'))
    expect(load, 'dry-run 也校验台账（几十毫秒、不写盘）').toBeLessThan(idx('if (ARGS.dryRun) {'))
  })
  it('planGuard 拦在 dry-run 早退与起 slot 之前（判据只有一条通路，dry-run 由它自己放行）', () => {
    const guard = idx('planGuard({')
    expect(guard, '0 计划轮没有拦在起 slot 前').toBeLessThan(idx('manifests.forEach(prepareSlot)'))
    expect(idx('if (planIssue) throw'), 'planGuard 的理由没有变成抛').toBeLessThan(idx('if (ARGS.dryRun) {'))
  })
  it('对账只剩一次调用：unexplained 进 poolExitCode 的硬计数，unused / drift 只打建议行', () => {
    const start = idx('return poolExitCode({')
    const call = MAIN.slice(start, MAIN.indexOf('})', start))
    expect(call, '未登记 skip 必须是硬失败').toMatch(/unexplainedSkips: skipReport\.unexplained\.length/)
    expect(call, '台账陈旧与收集漂移不得参与退出码（那不是本轮的健康问题）').not.toMatch(/unused|drift/)
    expect(MAIN, '基准要取 merged.skips（.d.mts 里 MergedStats.skips 就是这么声明的）')
      .toMatch(/skipRegistryReport\(merged\.skips, allowedSkips/)
    expect(SHELL, '收尾再读一次台账 = F1 的原始缺陷还在').not.toMatch(/loadExpectedSkips|collectSkips\(/)
    expect(SHELL, 'statsOf 自己 walk skip 就会与 collectedSkips 两份口径漂移').toMatch(/collectedSkips\(j\)/)
    expect(MAIN).toMatch(/台账陈旧/)
  })
})

describe('renderer-memory 的台账键与 LQDP_PROBE_FILE 解耦（复核附带的那只真坑）', () => {
  const entry = REGISTRY.find((e) => e.file === 'data/renderer-memory.spec.ts')
  it('台账里那条探针 skip 的标题是静态的（不含 env 插值痕迹，也不含通配/方括号字符）', () => {
    expect(entry, 'expected-skips.json 里没有 renderer-memory 的登记').toBeTruthy()
    expect(entry!.title).toMatch(/^@p2 /)
    expect(entry!.title).not.toMatch(/[$][{]|\*|\?|\[/)
  })
  it('spec 源码里 test() 的标题逐字等于台账标题 ⇒ 换 LQDP_PROBE_FILE 也不会产生未登记 skip', () => {
    expect(PROBE_SPEC, '探针标题必须写成静态字符串').toContain(`test('${entry!.title}'`)
    expect(PROBE_SPEC, '标题里插 PROBE_KEY ⇒ 文档里的 STS8200_CP 工作流会造出一条未登记 skip ⇒ 健康轮退 1')
      .not.toMatch(/test\(`[^`]*PROBE_KEY/)
    expect(PROBE_SPEC, '被测文件仍要写在产物/日志里（只是不进标题）').toMatch(/probeKey: PROBE_KEY/)
  })
})
