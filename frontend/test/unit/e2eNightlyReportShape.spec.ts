// frontend/test/unit/e2eNightlyReportShape.spec.ts
// T2：GATE-2 余下的两条 fail-open 形状（由 47f2bdac 那批的作者报出，本文件独立成档而不是并进
// e2eNightlyOrchestration.spec.ts —— 那份已 536/600 行，仓库的 600 行闸（lineLimit.spec.ts）按**精确行数**
// 豁免、本批不许加 EXEMPT，所以新钉一律落这里；两条既有钉法（判定核纯函数 + 壳的作用域源码断言）照抄过来）。
//
// ① `--report-only` 漏写产物路径 ⇒ **落进真跑一轮**。旧入口 `args.find((a, i) => args[i - 1] === '--report-only')`
//   找的是「旗标后面那个参数」，路径缺了它就求值成 undefined ⇒ 整块被跳过 ⇒ 继续走真跑：扫端口、取锁、
//   跑池 10–25min、往时间序列写行。一条打错的自证命令就能在共享机器上起一场无人值守全量
//   （同族记录：`--files=` 的等号式不被识别 ⇒ 真起门禁；`--report-only` 后面跟另一个旗标时，旧写法把那个
//   **旗标当文件名**读，理由是"文件不存在"而不是"你没给路径"）。修：入口只看旗标在不在，缺路径/拿旗标当路径
//   /等号式之外的写法一律拒判 + 非零退出，绝不落进真跑。
// ② 形状认得出但**零用例证据** ⇒ 被读成"没毛病"。`suites: []` + 一个 stats 对象的 Playwright 产物会正确地
//   判成 results，然后打印「specs=0 · 不判 DEGRADED · hard=0」并以 0 退出 —— 一条判据都没跑，输出与干净轮同形。
//   池侧对同一形状早有地板（`pool-core.classifySlotHealth` 的 `specs === 0 ⇒ INFRA`、`planGuard` 的 0 计划拒起），
//   `--report-only` 这条通路没有。修：describeEvidenceGap()/hasCaseEvidence() 判「这份产物带没带用例证据」，
//   零证据走与 unknown **同族但措辞不同**的拒判通路（动作不同：unknown = 拿错文件/产物改形，
//   零证据 = 池崩过或选择器一条没匹配到 ⇒ 重跑 / 修选择器）。
//
// 壳按约定不写自动化覆盖（自证靠 --dry-run 与真实命令），所以①的入口与时序用作用域源码断言钉，
// 另用真实命令跑一遍留证：tasks/w1/gate2f-{red,green}.log。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import * as orch from '../../e2e/helpers/nightly-orchestration.mjs'
// 阈值只在 nightly-gates.mjs 一份：本文件需要"大数"时从它推，不复制字面量。
import { THRESHOLDS } from '../../e2e/helpers/nightly-gates.mjs'

const detectReportShape = (orch as unknown as {
  detectReportShape?: (json: unknown) => 'merged' | 'results' | 'unknown'
}).detectReportShape!
/** 本批新增的导出全部软取：缺了只是 undefined，红证据落在断言上而不是整文件加载失败 */
const hasCaseEvidence = (orch as unknown as {
  hasCaseEvidence?: (json: unknown, shape: string) => boolean
}).hasCaseEvidence!
const describeEvidenceGap = (orch as unknown as {
  describeEvidenceGap?: (json: unknown, shape: string) => string
}).describeEvidenceGap!
const STATS_COUNT_KEYS = (orch as unknown as { STATS_COUNT_KEYS?: string[] }).STATS_COUNT_KEYS!

/** 池 merged 形状（判别字段 specs/passCount/wallMs 齐备） */
const mergedShape = (specs: number) => ({
  specs, passCount: specs, wallMs: 620_000,
  stats: { expected: specs, unexpected: 0, flaky: 0, skipped: 0 }, slots: 4, efficiency: 3.0,
})
/** Playwright results 形状（判别字段 suites/stats 齐备），套件树与计数桶由参数给 */
const resultsShape = (suites: unknown[], stats: Record<string, number> = {}) => ({
  config: { rootDir: 'frontend/e2e' }, suites, errors: [],
  stats: { startTime: '2026-11-30T02:00:00.000Z', duration: 8123, ...stats },
})

describe('证据闸：形状认得出 ≠ 这份产物带用例证据', () => {
  // ↓ 本批事故现场（②）：形状这一维判得**对**（results），内容里却一条用例都没有。
  //   修前实测打印「specs=0 · 不判 DEGRADED · hard=0」并退 0（见 tasks/w1/gate2f-red-cli-empty-results.txt）。
  it('suites=[] 的 results 产物：形状仍是 results，但证据闸必须拒', () => {
    const empty = resultsShape([], { expected: 0, skipped: 0, unexpected: 0, flaky: 0, orphaned: 0 })
    expect(detectReportShape(empty), '上一批的修法别退回去：空套件树照样是合法的 results 形状').toBe('results')
    expect(hasCaseEvidence(empty, 'results')).toBe(false)
    expect(describeEvidenceGap(empty, 'results'), '要说清"没有 spec 条目"，不能只回一个 false').toMatch(/套件树/)
  })

  it('merged 形状：specs>0 才算有证据（池只为崩过/空跑的轮写 specs=0）', () => {
    expect(hasCaseEvidence(mergedShape(612), 'merged')).toBe(true)
    expect(hasCaseEvidence(mergedShape(0), 'merged')).toBe(false)
    expect(describeEvidenceGap(mergedShape(0), 'merged'), '缺口要报到人话（specs 的实际值）').toMatch(/specs/)
    // 崩池轮的 merged 同样是 specs=0 的形状：证据闸先于 VOID 判，拒判比"什么都判不动"诚实
    expect(hasCaseEvidence({ ...mergedShape(0), verdict: 'VOID (infra)', infraSlots: [1] }, 'merged')).toBe(false)
  })

  it('套件树嵌套着数（与壳的 parseReport 同口径：一条 spec 条目记 1）', () => {
    const flat = resultsShape([{ title: 'a.spec.ts', specs: [{ title: 't1', tests: [] }], suites: [] }], { expected: 1 })
    const nested = resultsShape(
      [{ title: 'dir', specs: [], suites: [{ title: 'b.spec.ts', specs: [{ title: 't2' }] }] }], { expected: 1 })
    expect(hasCaseEvidence(flat, 'results')).toBe(true)
    expect(hasCaseEvidence(nested, 'results')).toBe(true)
    // 树里有节点但**没有 spec 条目**（选择器只匹配到目录/文件壳）⇒ 仍然零证据
    expect(hasCaseEvidence(resultsShape([{ title: 'c.spec.ts', specs: [], suites: [] }], { expected: 0 }), 'results'))
      .toBe(false)
  })

  it('stats 计数桶全为 0 ⇒ 零证据；计时字段（startTime/duration）不算证据', () => {
    const tree = [{ title: 'a.spec.ts', specs: [{ title: 't1', tests: [] }], suites: [] }]
    expect(hasCaseEvidence(resultsShape(tree, { expected: 0, skipped: 0, unexpected: 0, flaky: 0 }), 'results'))
      .toBe(false)
    expect(describeEvidenceGap(resultsShape(tree, { expected: 0, skipped: 0 }), 'results')).toMatch(/全为 0/)
    // 一条都没跑通但**有结局记录**（全跳过 / 全孤儿）⇒ 算证据：选择器确实匹配到了东西
    expect(hasCaseEvidence(resultsShape(tree, { skipped: 40 }), 'results')).toBe(true)
    expect(hasCaseEvidence(resultsShape(tree, { orphaned: 3 }), 'results')).toBe(true)
  })

  it('证据闸只管"有没有跑过东西"，多与少仍归 nightly-gates 判（两条不越界、不复制阈值）', () => {
    // 超 ceiling 的产物当然"有证据"（违反由 gateBreaches 报），1 例也算"有证据"
    expect(hasCaseEvidence(mergedShape(THRESHOLDS.specs + 1), 'merged')).toBe(true)
    expect(hasCaseEvidence(mergedShape(1), 'merged')).toBe(true)
    // 判据是「零 vs 非零」，所以除 0 之外不需要任何数：计数桶表只列字段名
    expect(STATS_COUNT_KEYS, 'Playwright stats 的结局桶（duration/startTime 是计时字段，不能算证据）')
      .toEqual(['expected', 'unexpected', 'flaky', 'skipped', 'orphaned'])
  })

  it('非 merged/results 的形状与非法输入一律不算有证据（unknown 的兜底不许从这里复活）', () => {
    expect(hasCaseEvidence(mergedShape(612), 'unknown')).toBe(false)
    expect(hasCaseEvidence(mergedShape(612), 'merged' + 'x')).toBe(false)
    expect(hasCaseEvidence(null, 'merged')).toBe(false)
    expect(hasCaseEvidence([], 'results')).toBe(false)
    expect(hasCaseEvidence('{"suites":[]}', 'results')).toBe(false)
    // merged 侧 specs 缺失/非数：形状那维已会拒，但证据闸自己也不许把 undefined 读成"有"
    expect(hasCaseEvidence({ passCount: 5, wallMs: 1 }, 'merged')).toBe(false)
    expect(hasCaseEvidence({ specs: NaN, passCount: 0, wallMs: 0 }, 'merged')).toBe(false)
    expect(describeEvidenceGap(null, 'unknown'), '拒判那行要能说出缺什么，不能是空串').not.toBe('')
  })
})

describe('壳的 --report-only 入口与两条拒判通路（scripts/e2e_nightly.mjs 作用域源码钉）', () => {
  const SRC = readFileSync(new URL('../../../scripts/e2e_nightly.mjs', import.meta.url), 'utf8')
  /** 负向断言只看代码：注释里写下"旧写法长什么样"正是本批要防的那句（同既有 spec 的规矩） */
  const codeOf = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  /** 从判旗那行到复盘块结束（`function git(` 之前）——块里出现任何一轮会做的事都是红 */
  const region = SRC.slice(SRC.indexOf("const REPORT_ONLY"), SRC.indexOf('function git('))
  const regionCode = codeOf(region)

  it('入口条件由**旗标在不在**决定，而不是"旗标后面有没有跟东西"', () => {
    expect(SRC.indexOf("const REPORT_ONLY"), '判旗那行要在，否则本文件整批钉的是空气').toBeGreaterThan(-1)
    const flagLine = (SRC.match(/^const REPORT_ONLY = .*$/m) ?? [])[0] ?? ''
    expect(flagLine, '入口必须自己匹配 --report-only 这个 token').toMatch(/=== '--report-only'/)
    expect(codeOf(flagLine), '旧写法找的是"旗标后面那个参数" ⇒ 漏路径就整块跳过、落进真跑一轮')
      .not.toMatch(/args\.find\(\(a, i\) => args\[i - 1\]/)
    expect(codeOf(flagLine), '等号式 --report-only=path 必须一起认（同族陷阱：--files= 等号式不被识别 ⇒ 真起门禁）')
      .toMatch(/--report-only=/)
    expect(region, '块必须真的挂在判旗变量上').toMatch(/if \(REPORT_ONLY\) \{/)
  })

  it('漏路径不可能落到跑轮次的代码：三条拒判都非零退出，第四条才是复盘的正常离开', () => {
    const exits = [...regionCode.matchAll(/process\.exit\((\d)\)/g)].map((m) => Number(m[1]))
    expect(exits, '缺路径 / 形状认不出 / 零用例证据 ⇒ exit 1；复盘成功 ⇒ exit 0。少一条就有一条落进真跑')
      .toEqual([1, 1, 1, 0])
    for (const probe of ['precheck()', 'acquireLock(', 'fs.mkdirSync(OUT_ROOT', 'fs.mkdirSync(outDir', 'spawnSync']) {
      expect(regionCode, `${probe} 属于真跑那一轮，复盘块里出现一次都说明漏路径能走到它`)
        .not.toContain(probe)
    }
    // 结构性顺序：整块（含三条 exit 1）排在第一次落盘与前置门之前 ⇒ 块内没 exit 就等于没走到轮次代码
    expect(SRC.indexOf('fs.mkdirSync(OUT_ROOT'), '取锁的父目录只能由真跑建，必须排在复盘块之后')
      .toBeGreaterThan(SRC.indexOf('function git('))
    expect(regionCode.indexOf('hasCaseEvidence(parsed, shape)') < regionCode.indexOf('parseMerged(reportPath)'),
      '零证据要在解析之前拒：拿着一条用例都没有的产物去算阈值没有意义').toBe(true)
  })

  it('缺路径 / 拿旗标当路径 ⇒ 用法 + 拒判 + hard=-（不是"文件不存在"，更不是悄悄真跑一轮）', () => {
    const parts = regionCode.split(/process\.exit\(1\)/)
    expect(parts, '三条拒判通路各以 exit 1 离开：缺路径、形状认不出、零用例证据').toHaveLength(4)
    const [missingPath, unknownShape, zeroEvidence] = parts
    expect(codeOf(missingPath), '缺路径时先把正确写法打出来，打错的人才知道改什么').toMatch(/用法/)
    expect(missingPath, '缺路径的 hard 必须是 -（这一维没跑），不能是 0（0 会被读成零违反）')
      .toMatch(/printConclusion\('REPORT-ONLY', \{\}/)
    expect(missingPath).toMatch(/拒判/)
    expect(missingPath, '下一个参数是旗标时要拒，而不是把它当文件名读进 readFileSync')
      .toMatch(/startsWith\('-'\)/)
    expect(missingPath, '两种缺路径的形状（没参数 / 参数是旗标）要分开说，别都推给"文件不存在"')
      .toMatch(/没给产物路径/)
    expect(missingPath, '路径缺失要在读盘之前拒（否则错误信息会把"没给路径"报成"文件不存在"）')
      .not.toMatch(/fs\.readFileSync\(reportPath/)
    // 措辞必须与形状拒判分开：操作者动作不同（拿错文件 vs 重跑 / 修选择器）
    expect(unknownShape).toMatch(/形状认不出/)
    expect(zeroEvidence).toMatch(/零用例证据/)
    expect(zeroEvidence, '零证据的措辞不能整句复用 unknown（两条的动作不同）').not.toMatch(/形状认不出/)
    expect(zeroEvidence, '拒判那行要说清是哪一种形状带的零证据').toMatch(/形状=\$\{shape\}/)
    expect(zeroEvidence, '零证据同样必须 hard=- 且写明"一条判据都没跑"').toMatch(/一条判据都没跑/)
    expect(zeroEvidence, '崩池/选择器没匹配到才是这条的真实成因，报话要指到重跑').toMatch(/重跑/)
    expect(regionCode, '证据判据住在判定核（能被上面那组用例钉住），壳里不许复制一套字段名')
      .toMatch(/describeEvidenceGap\(/)
    expect(regionCode).toMatch(/hasCaseEvidence\(/)
  })

  it('两条既有通路仍完好：真产物仍走分派解析，复盘块仍什么都不写', () => {
    expect(regionCode, "merged 形状走 parseMerged、results 走 parseReport（按内容判，非文件名）")
      .toMatch(/shape === 'merged' \? parseMerged\(reportPath\) : parseReport\(reportPath\)/)
    expect(region, '--report-only 里出现写盘就是在给时间序列掺假轮次').not.toMatch(/writeFileSync|mkdirSync/)
    // 反向门：把证据闸挪到形状判定之前（shape 还没值）或干脆一律拒判，都是另一种"什么都不判"
    expect(regionCode.indexOf("shape === 'unknown'"), '零证据闸必须排在形状判定之后（否则 shape 还没值）')
      .toBeLessThan(regionCode.indexOf('hasCaseEvidence(parsed, shape)'))
  })
})
