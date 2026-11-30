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
  // 收尾 item6（复核建议 + 协调者拍板）：`[` 的两条规则**故意不同** —— file 仍禁、title 放开。
  // 放开的代价是零（对账是 Set.has 在字面 `file::title` 上做的，标题里的 `[` 冒充不了任何通配），
  // 而禁着的代价是仓内 3 条既有标题永远登记不了（现量命令写在 pool-core.validateSkipRegistry 的 docblock 上）。
  it('title 里的字面方括号必须**放行**（本仓 3 条既有标题带 [B3A-…]，禁了就永远登记不了永久 skip）', () => {
    const titles = [
      '重复文件：一键策略只覆盖未改选的组，手改那组原样保留 [B3A-T8C3]',
      '拨了策略没点应用 ⇒ 未改选的组仍留最早（标签不许承诺默认）[B3A-F2A]',
      '截断提示：总数 > 展示数才渲染进卡片，反向不渲染 [B3A-F2NOTE]',
    ]
    for (const title of titles) {
      expect(validateSkipRegistry([{ file: 'data/duplicate-keep.spec.ts', title }]), title)
        .toEqual(new Set([`data/duplicate-keep.spec.ts::${title}`]))
    }
  })
  it('但 file 里的 [ 与两个字段里的 * / ? 仍然一律拒（file 是路径位，[abc] 长得就像真 glob 字符类）', () => {
    expect(() => validateSkipRegistry([{ file: 'data/[ab].spec.ts', title: 't' }])).toThrow(/通配\/方括号/)
    expect(() => validateSkipRegistry([{ file: 'data/x.spec.ts', title: '带 [ 的标题但不带通配' }])).not.toThrow()
    expect(() => validateSkipRegistry([{ file: 'data/x.spec.ts', title: '带 ? 的标题' }])).toThrow(/通配\/方括号/)
    expect(() => validateSkipRegistry([{ file: 'data/x?.spec.ts', title: 't' }])).toThrow(/通配\/方括号/)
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
    // 键集仍是**精确四键**（收尾 item1 之后多一个 floor）：这里不给 statsSkipped ⇒ 全量轮没基准 = floor 有理由，
    // 而不是悄悄 return null（fail-open 正是 item1 要堵的那只洞）。
    expect(skipRegistryReport([], new Set())).toEqual({
      unexplained: [], unused: [], drift: null, floor: expect.any(String),
    })
  })
  it('drift = 收集条数 − Playwright stats.skipped（真实轮 21−21=0；setup 被 skip 那种漂移要能被看见）', () => {
    const allowed = validateSkipRegistry([{ file: 'a.spec.ts', title: 't' }])
    expect(skipRegistryReport([{ file: 'a.spec.ts', title: 't' }], allowed, { statsSkipped: 1 }).drift).toBe(0)
    expect(skipRegistryReport([{ file: 'a.spec.ts', title: 't' }], allowed, { statsSkipped: 3 }).drift).toBe(-2)
    expect(skipRegistryReport([{ file: 'a.spec.ts', title: 't' }], allowed).drift).toBeNull()
  })
})

describe('skip 口径硬下限 floor（收尾 item1：形状变化不得让整条对账静默）', () => {
  const allowed = validateSkipRegistry([{ file: 'a.spec.ts', title: 't' }])
  const ONE = [{ file: 'a.spec.ts', title: 't' }]
  it('全量轮 stats.skipped > 0 而收集到 0 条 ⇒ floor 拦：那一刻 unexplained 恒空，白名单外 skip 可以整批隐形', () => {
    const r = skipRegistryReport([], allowed, { statsSkipped: 3, fullRun: true })
    expect(r.unexplained).toEqual([])   // ← 报告本身依旧「干净」，这正是 item1 的 fail-open 形状
    expect(r.drift).toBe(-3)
    expect(r.floor, '收集 0 条而分桶报 3 条 = reporter 形状变化，只能当建议行 ⇒ 本轮照样退 0').toMatch(/硬失败/)
    expect(r.floor).toMatch(/0 条/)
  })
  it('全量轮收集数 ≠ stats.skipped（哪怕两边都非 0）⇒ 同样拦，理由里要带差值', () => {
    const r = skipRegistryReport(ONE, allowed, { statsSkipped: 4, fullRun: true })
    expect(r.drift).toBe(-3)
    expect(r.floor).toMatch(/硬失败/)
    expect(r.floor).toMatch(/差 -3/)
  })
  it('全量轮收集 == stats.skipped ⇒ floor 为 null（真实轮 013950-61200 实测 21 == 21，新闸不得误伤健康轮）', () => {
    expect(skipRegistryReport(ONE, allowed, { statsSkipped: 1, fullRun: true }).floor).toBeNull()
    expect(skipRegistryReport([], allowed, { statsSkipped: 0, fullRun: true }).floor).toBeNull()
  })
  it('收窄轮（--only-slot / --files=）不判 floor：不同基数不可比 ≠ 失败 ⇒ 由壳显式打「本轮未对账」', () => {
    expect(skipRegistryReport([], allowed, { statsSkipped: 3, fullRun: false }).floor).toBeNull()
  })
  it('全量轮但压根没给基准 ⇒ 也拦（忘传参不许等于关掉闸门）', () => {
    expect(skipRegistryReport(ONE, allowed, { fullRun: true }).floor).toMatch(/基准/)
  })
  it('默认即全量轮：漏写 fullRun 的新调用方落在严的一边', () => {
    expect(skipRegistryReport([], allowed, { statsSkipped: 1 }).floor).toMatch(/硬失败/)
  })
  it('floor 进退出码：非空即 1，且排在「复跑只判出抖动 ⇒ 放行」之前（复跑绿解释不了对账瞎掉）', () => {
    const jitter = { confirmed: [], loadFlakes: ['a.spec.ts'], unresolved: [], countsBlock: false }
    expect(poolExitCode({
      verdict: 'MEASURED', recheck: jitter, gate: { exitCode: 0 }, codes: [1], unexpected: 1,
      unexplainedCodes: [], plannedSpecs: 10, executedSpecs: 10, unexplainedSkips: 0, skipFloor: '收集 0 vs 分桶 3',
    })).toBe(1)
    expect(poolExitCode({
      verdict: 'MEASURED', recheck: jitter, gate: { exitCode: 0 }, codes: [1], unexpected: 1,
      unexplainedCodes: [], plannedSpecs: 10, executedSpecs: 10, unexplainedSkips: 0, skipFloor: null,
    })).toBe(0)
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
    // 收尾 item3：原来这条是 `expect(MAIN).toMatch(/台账陈旧/)` —— 匹的是**注释文字**，
    // 把整个 log 块删掉、只留注释它照样绿。改成钉可执行的那次 log 调用（条件 + 实参都从 skipReport 取）。
    expect(MAIN, '台账陈旧的建议行必须是真在打（不是注释）：条件取 skipReport.unused.length，正文取同一个数')
      .toMatch(/if \(skipReport\.unused\.length\) \{\s*\n\s*log\(`skip 台账陈旧（建议，不拦）：\$\{skipReport\.unused\.length\}/)
    expect(MAIN, 'drift 建议行同样要真的在打（同族：注释不算接线）')
      .toMatch(/if \(skipReport\.drift[\s\S]{0,40}?log\(`skip 收集与 Playwright 分桶不一致/)
  })
  it('口径下限的三件输入都钉住（收尾 item1/item2：删掉任一实参 = 建议行与硬失败双双消失而 24 例仍绿）', () => {
    expect(MAIN, '第三个实参被删 ⇒ drift 永远 null、floor 永远「没基准」⇒ item1 的硬下限形同不存在')
      .toMatch(/skipRegistryReport\(merged\.skips, allowedSkips,\s*\{\s*statsSkipped: merged\.stats\.skipped,\s*fullRun\s*\}\)/)
    expect(MAIN, '「本轮是否全量」只能有一份判据（gate 与对账各写一遍迟早漂移）')
      .toMatch(/const fullRun = FILES\.length === 0 && only === null/)
    expect(MAIN, 'gate 要复用那份判据，别再手抄一遍条件').toMatch(/poolGateOutcome\(merged, buckets\.length, \{ fullRun \}\)/)
    const start = idx('return poolExitCode({')
    const call = MAIN.slice(start, MAIN.indexOf('})', start))
    expect(call, 'floor 不进退出码 = 硬下限只打日志不拦（item1 的洞原样留着）').toMatch(/skipFloor: skipReport\.floor/)
    expect(call, '建议行的两个字段不得混进退出码').not.toMatch(/unused/)
    expect(MAIN, 'floor 必须有一行硬失败日志（拦了却不说为什么 = 事后无法归因）')
      .toMatch(/if \(skipReport\.floor\) \{\s*\n\s*log\(`skip 台账口径下限（硬失败/)
    expect(MAIN, '收窄轮必须显式说「本轮没做口径对账」，不许让人以为对账通过')
      .toMatch(/if \(!fullRun\) \{\s*\n\s*log\(`skip 台账口径下限（收窄轮未对账/)
  })
})

/**
 * 抠出源码里每个 `test()` 的**标题实参原文**（收尾 item4）。
 * 引号/括号感知的扫描，不是正则一行流：`test('a,b', …)` 这种带逗号的标题不能被切在半截。
 * `.test(` / `test.describe(` 前一个是 `.` 或单词字符 ⇒ 不算一条用例的标题位。
 */
function rawTestTitleArgs(src: string): string[] {
  const out: string[] = []
  for (let i = src.indexOf('test('); i >= 0; i = src.indexOf('test(', i + 1)) {
    const prev = src[i - 1]
    if (prev && /[\w.$]/.test(prev)) continue
    let depth = 0, quote = '', j = i + 5
    while (j < src.length) {
      const c = src[j]
      if (quote) { if (c === '\\') j++; else if (c === quote) quote = '' }
      else if (c === "'" || c === '"' || c === '`') quote = c
      else if (c === '(' || c === '[' || c === '{') depth++
      else if (c === ')' || c === ']' || c === '}') { if (depth === 0) break; depth-- }
      else if (c === ',' && depth === 0) break
      j++
    }
    out.push(src.slice(i + 5, j).trim())
  }
  return out
}

/** 标识符标题回溯到它的 const/let 初始化式（最多 3 层，防自引用死循环） */
function resolveTitleExpr(src: string, expr: string): string {
  let cur = expr
  for (let d = 0; d < 3; d++) {
    const id = /^([A-Za-z_$][\w$]*)$/.exec(cur)
    if (!id) break
    const decl = new RegExp(`\\b(?:const|let|var)\\s+${id[1]}\\s*=\\s*([^;\\n]*)`).exec(src)
    if (!decl || decl[1].trim() === cur) break
    cur = decl[1].trim()
  }
  return cur
}
/** 标题的**真实来源**：`const t = \`…${PROBE_KEY}…\`; test(t, …)` 在这一层才露出来 */
function testTitleExprs(src: string): string[] {
  return rawTestTitleArgs(src).map((e) => resolveTitleExpr(src, e))
}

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
  // 收尾 item4：上面那条负向断言只防「模板串直接写在 test( 后面」，`const t = \`…${PROBE_KEY}…\`; test(t, …)`
  // 这一刀间接插值完全漏掉（已在 scratch 变异体上验证：旧断言对变异体仍绿）。下面按**标题的真实来源**判。
  it('抽取器自己不瞎：test() 标题抠得到、且抠到的就是台账那条（否则下面两条恒真是空断言）', () => {
    const titles = testTitleExprs(PROBE_SPEC)
    expect(titles.length, 'renderer-memory.spec.ts 里一个 test() 标题都没抠到 ⇒ 抽取器坏了').toBeGreaterThan(0)
    expect(titles.some((t) => t.includes(entry!.title)), `抠到的标题实参里没有台账条目：${JSON.stringify(titles)}`).toBe(true)
  })
  it('任何 test() 标题实参（含沿标识符回溯）都不得提到 PROBE_KEY ⇒ 台账键与 LQDP_PROBE_FILE 彻底解耦', () => {
    for (const t of testTitleExprs(PROBE_SPEC)) {
      expect(t, `标题实参引用了 PROBE_KEY ⇒ 换探针料号就冒白名单外 skip`).not.toMatch(/PROBE_KEY/)
      expect(t, '标题实参带 ${ 插值 = 运行期拼的，台账键同样不稳定').not.toMatch(/\$\{/)
    }
  })
})
