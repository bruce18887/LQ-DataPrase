// frontend/test/unit/e2eNightlyOrchestration.spec.ts
// T2：夜跑的**编排判据**（结论怎么定、锁怎么拿）。1.0 复审 G2/J13/J15 三条假绿逐个钉死：
// ① unit/T1/T3 的退出码必须进结论（旧壳完全没看 T3，且解释器不过关时把已跑出的 unit 红丢掉）；
// ② 锁必须**独占创建**（旧壳 existsSync→writeFileSync 两步，两个会话能同时过）；
// ③ 崩池轮必须走 isVoided（旧 --report-only 只看 rep.voidInfra，池写的字段是 verdict ⇒ 塌方轮被打印成"不判 DEGRADED"）。
// 判据本体住 frontend/e2e/helpers/nightly-orchestration.mjs，阈值仍只在 nightly-gates.mjs 一份。
// IO 壳 scripts/e2e_nightly.mjs 按约定不写自动化覆盖（用 --dry-run 自证），但**前置顺序**本身就是契约，
// 所以文件末了钉一条源码顺序断言（同 elementPlusUsage.spec 钉 main.ts 导入顺序的先例）。
//
// 复审回炉的四条（GATE-2 fix）：①摘陈旧锁走无条件 rmSync + 释放不验属主 ⇒ 两个进程能同时持锁；
// ②hardCount 默认 0 ⇒ 漏传的调用方能把硬门槛红写成 PASSED；③「VOID 排在 unit/T1 之后」这个最要紧的
// 序没有用例钉；④壳不打末尾结论行、run.log 不含 unit 档 ⇒ 只因 unit 红的轮次事后不可归因。
//
// 质量复审再收的三条（GATE-2 三轮）：①三档全文要**各档跑完立刻追加**，不是攒到 T3 之后一次写
// —— 历史失败形状正是「崩在池档中途」（lessons 2026-10-13/14），一次写等于三档全丢，缺陷 ④ 白修；
// ②轮次目录只能由**第一次真要写档**建出来（连"取锁后就建"都还会给解释器门那轮留空目录，scratch 树
// 实跑实测），否则被端口/脏门/锁挡掉的 SKIPPED 轮留一个空目录（与 --dry-run 被否的同一句「读的人以为
// 跑过一轮」）；③`pid = process.pid` 的默认值让这个「判定核不碰环境」的纯
// 模块自己去读进程 ⇒ 改由壳显式传，模块缺参就抛。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as orch from '../../e2e/helpers/nightly-orchestration.mjs'
// 阈值的唯一来源：本文件只引它、不复制数（构造"真违反"的 fixture 时从 THRESHOLDS 推）。
import { THRESHOLDS, gateBreaches } from '../../e2e/helpers/nightly-gates.mjs'

const { STALE_LOCK_MS, acquireLock, nightlyResult } = orch
/** 释放半边是回炉新增的导出：软取命名空间，缺了只是 undefined，红证据落在断言上而不是整文件加载失败 */
const releaseLock = (orch as unknown as {
  releaseLock?: (deps: { fs: object; lockPath: string; pid?: number }) => boolean
}).releaseLock

/** 一次测量有效、零硬门槛的池产物（字段取 merged.json 的判据子集） */
const measured = {
  specs: 612, wallMs: 12.3 * 60_000, perSpecMs: 3_050, efficiency: 3.0,
  stats: { unexpected: 0, flaky: 0, skipped: 0 }, verdict: 'MEASURED',
}
const allGreen = { pytestStatus: 0, unitStatus: 0, t1Status: 0, t3Status: 0, rep: measured, hardCount: 0 }

describe('nightlyResult：结论吃全部退出码', () => {
  it('四档全零 + 零硬门槛才是 PASSED', () => {
    expect(nightlyResult(allGreen)).toBe('PASSED')
  })

  it('pytest 缺失一律 SKIPPED —— 哪怕 unit 已经红了也不能改判（解释器不过关时 unit 根本不该跑）', () => {
    expect(nightlyResult({ ...allGreen, pytestStatus: 1, unitStatus: 1, t1Status: 1 })).toBe('SKIPPED')
    // 重排后的真实形态：unit/T1/T3 都没跑（null）⇒ 跳过不是失败
    expect(nightlyResult({
      pytestStatus: 1, unitStatus: null, t1Status: null, t3Status: null, rep: null, hardCount: 0,
    })).toBe('SKIPPED')
  })

  it('unit 红 ⇒ FAILED（旧壳先跑 unit 再判解释器，那条红被整条丢弃）', () => {
    expect(nightlyResult({ ...allGreen, unitStatus: 1 })).toBe('FAILED')
    expect(nightlyResult({ ...allGreen, unitStatus: null })).toBe('FAILED') // 该跑而没跑成也不许绿
  })

  it('T1（后端全套）红 ⇒ FAILED', () => {
    expect(nightlyResult({ ...allGreen, t1Status: 1 })).toBe('FAILED')
  })

  it('T3 退出码非零 ⇒ FAILED（旧壳把这个退出码整个忽略了）', () => {
    expect(nightlyResult({ ...allGreen, t3Status: 1 })).toBe('FAILED')
  })

  it('崩池轮判 VOID-INFRA：池为崩池给的就是 exit 3，不能被当成普通红 FAILED 而丢掉"请重跑"', () => {
    const voided = { ...measured, verdict: 'VOID (infra)', infraSlots: [2] }
    expect(nightlyResult({ ...allGreen, t3Status: 3, rep: voided })).toBe('VOID-INFRA')
  })

  it('VOID 判定走 isVoided 的两条形状：池的 verdict 与旧串行产物的 voidInfra', () => {
    expect(nightlyResult({ ...allGreen, rep: { ...measured, voidInfra: true } })).toBe('VOID-INFRA')
    expect(nightlyResult({ ...allGreen, rep: { ...measured, verdict: 'VOID (infra)' } })).toBe('VOID-INFRA')
  })

  it('硬门槛计数参与结论（趋势告警由调用方过滤后传入）', () => {
    expect(nightlyResult({ ...allGreen, hardCount: 1 })).toBe('FAILED')
  })

  it('T3 说自己成功却没有产物 ⇒ FAILED，绝不记成绿', () => {
    expect(nightlyResult({ ...allGreen, rep: null })).toBe('FAILED')
  })

  // ↓ 缺陷 3：判据顺序是**行为契约**，不是风格。把 isVoided 挪到 unit/T1 之前，下面两条立刻红，
  // 而 GATE-2 那 18 条全绿 —— 也就是说这条序当时没有任何东西钉着。
  it('VOID 排在 unit/T1 **之后**：崩池轮若 unit 或 T1 已经红，结论是 FAILED 不是 VOID-INFRA', () => {
    const voided = { ...measured, verdict: 'VOID (infra)', infraSlots: [2] }
    // 环境塌方不豁免前两步的证据：那两条红与池崩没崩无关，被 VOID 遮掉就是假绿
    expect(nightlyResult({ ...allGreen, t3Status: 3, rep: voided, unitStatus: 1 })).toBe('FAILED')
    expect(nightlyResult({ ...allGreen, t3Status: 3, rep: voided, t1Status: 1 })).toBe('FAILED')
    expect(nightlyResult({ ...allGreen, t3Status: 3, rep: voided, unitStatus: null })).toBe('FAILED')
    // 镜像：unit/T1 都绿才轮到 VOID —— 反过来把 VOID 提到最前也会让这四条里的后两条变 FAILED
    expect(nightlyResult({ ...allGreen, t3Status: 3, rep: voided, unitStatus: 0, t1Status: 0 })).toBe('VOID-INFRA')
  })

  // ↓ 缺陷 2：`hardCount = 0` 的默认值把硬门槛那一臂做成了「不传就当没违反」。
  it('hardCount 是必填项：undefined / NaN / 负数 / 非数都要抛，不许默默当 0', () => {
    // 一份**真有硬门槛违反**的产物（用例数超 ceiling、flaky 9 > 5）：漏传 hardCount 时旧实现判 PASSED。
    // 违反量从 `THRESHOLDS` 推、不写死 900：2026-11-30 ceiling 660 → 720 时，压线型 fixture
    // （如旧的 661）会**悄悄不再违反** ⇒ 这条用例只剩下「hardCount 必填」那一半牙齿。下一行先证输入确实是红的。
    const breach = { ...measured, specs: THRESHOLDS.specs + 180, stats: { unexpected: 0, flaky: 9 } }
    expect(gateBreaches(breach, 4).filter((b: { hard: boolean }) => b.hard).map((b: { key: string }) => b.key))
      .toEqual(['specs', 'flakes'])
    expect(nightlyResult({ ...allGreen, rep: breach, hardCount: 2 })).toBe('FAILED') // 先证这确实是红输入
    expect(() => nightlyResult({ ...allGreen, rep: breach, hardCount: undefined })).toThrow(/hardCount/)
    expect(() => nightlyResult({ ...allGreen, hardCount: undefined })).toThrow(/hardCount/)
    expect(() => nightlyResult({ ...allGreen, hardCount: NaN })).toThrow(/hardCount/)
    expect(() => nightlyResult({ ...allGreen, hardCount: -1 })).toThrow(/hardCount/)
    expect(() => nightlyResult({ ...allGreen, hardCount: '1' as unknown as number })).toThrow(/hardCount/)
    // 0 是合法值（本轮零违反）：抛的理由只能是「没传 / 不是数」，不能是「0 是 falsy」
    expect(nightlyResult({ ...allGreen, rep: breach, hardCount: 0 })).toBe('PASSED')
  })
})

describe('acquireLock：独占创建，陈旧才回收', () => {
  const NOW = 1_800_000_000_000
  const PID = 4242
  const PID_B = 5151
  const LOCK = 'tasks/e2e-nightly/e2e-nightly.lock'
  const OTHER = `other-session pid=999999\n`

  type Entry = { content: string; mtimeMs: number }
  type Hooks = {
    /** stat 拿到结果之后、返回调用方之前跑一段代码 —— 用来把另一个会话整轮塞进「我已经判完陈旧」这个窗口 */
    beforeStatReturn?: () => void
    /** 回收动作（rm / rename）真正执行之前跑一段代码 —— 另一个会话在我"决定摘"与"摘下去"之间跑完 */
    beforeBreak?: () => void
    /** 我把锁挪走之后，另一个会话当场占住它 */
    stealAfterBreak?: boolean
    /** 我问 LOCK 时它恰好消失（别人刚清），rm/rename/stat 一律先让它不见 */
    lockVanishes?: boolean
  }
  const err = (code: string) => Object.assign(new Error(code), { code })

  /** 一把锁的现场 = 一张文件名表：rename 连着 mtime 一起搬走，这正是它能替 rmSync 的理由 */
  function makeWorld(init: { held?: boolean; mtimeMs?: number } = {}) {
    const dir = new Map<string, Entry>()
    if (init.held) dir.set(LOCK, { content: OTHER, mtimeMs: init.mtimeMs ?? 0 })
    return { dir, calls: [] as string[] }
  }
  type World = ReturnType<typeof makeWorld>

  /** 只实现取锁/释放用到的那四个 fs 调用；每个会话一份视图，共享同一个 world */
  function fsView(w: World, who: string, h: Hooks = {}) {
    const hide = (p: string) => {
      if (h.lockVanishes && p === LOCK && w.dir.has(p)) {
        w.dir.delete(p)
        throw err('ENOENT')
      }
    }
    return {
      // flag:'wx' = 独占创建，存在即 EEXIST —— 原子性的全部来源
      writeFileSync(p: string, data: string, opts?: { flag?: string }) {
        w.calls.push(`${who} write ${p}`)
        if (opts?.flag !== 'wx') throw new Error('非独占写：锁可以被别人的轮次覆盖')
        if (w.dir.has(p)) throw err('EEXIST')
        w.dir.set(p, { content: data, mtimeMs: NOW })
      },
      readFileSync(p: string) {
        w.calls.push(`${who} read ${p}`)
        const e = w.dir.get(p)
        if (!e) throw err('ENOENT')
        return e.content
      },
      statSync(p: string) {
        w.calls.push(`${who} stat ${p}`)
        hide(p)
        const e = w.dir.get(p)
        if (!e) throw err('ENOENT')
        h.beforeStatReturn?.()
        return { mtimeMs: e.mtimeMs }
      },
      rmSync(p: string) {
        w.calls.push(`${who} rm ${p}`)
        h.beforeBreak?.()
        hide(p)
        w.dir.delete(p) // 不看内容：删掉的就是别人的也可能 —— 这个动作就是缺陷 1 的根
        if (h.stealAfterBreak) w.dir.set(LOCK, { content: OTHER, mtimeMs: NOW })
      },
      renameSync(from: string, to: string) {
        w.calls.push(`${who} rename ${from}->${to}`)
        h.beforeBreak?.()
        hide(from)
        const e = w.dir.get(from)
        if (!e) throw err('ENOENT')
        w.dir.delete(from)
        w.dir.set(to, e)
        if (h.stealAfterBreak) w.dir.set(LOCK, { content: OTHER, mtimeMs: NOW })
      },
    }
  }

  const acquire = (fs: object, pid = PID) =>
    acquireLock({ fs, lockPath: LOCK, pid, now: () => NOW })
  const release = (fs: object, pid = PID) => releaseLock!({ fs, lockPath: LOCK, pid })
  const holder = (w: World) => (w.dir.get(LOCK)?.content.match(/pid=(\d+)/) ?? [])[1]

  it('没有锁时独占写下自己的 pid', () => {
    const w = makeWorld()
    expect(acquire(fsView(w, 'A'))).toBe(true)
    expect(w.dir.get(LOCK)?.content).toContain(`pid=${PID}`)
  })

  it('4 小时内的别人的锁：判假并且**原样不动**（旧壳读到没锁就 writeFileSync，无 wx）', () => {
    const w = makeWorld({ held: true, mtimeMs: NOW - 60_000 })
    expect(acquire(fsView(w, 'A'))).toBe(false)
    expect(w.dir.get(LOCK)?.content).toBe(OTHER)
    // 判假的一方连"摘"这个动作都不该发生：碰别人的现场就是缺陷 1
    expect(w.calls.filter((c) => /\brm |rename /.test(c))).toEqual([])
  })

  it('超过 4 小时的陈旧锁视为上一轮崩溃残留，回收后归自己', () => {
    const w = makeWorld({ held: true, mtimeMs: NOW - STALE_LOCK_MS - 1 })
    expect(acquire(fsView(w, 'A'))).toBe(true)
    expect(w.dir.get(LOCK)?.content).toContain(`pid=${PID}`)
  })

  it('回收窗口里被别人抢走 ⇒ 让位，绝不覆盖对方的锁', () => {
    const w = makeWorld({ held: true, mtimeMs: NOW - STALE_LOCK_MS - 1 })
    expect(acquire(fsView(w, 'A', { stealAfterBreak: true }))).toBe(false)
    expect(w.dir.get(LOCK)?.content).toBe(OTHER)
  })

  it('锁在 stat 之前消失了（别人刚清）⇒ 不崩，按陈旧处理再抢一次', () => {
    const w = makeWorld({ held: true, mtimeMs: NOW - STALE_LOCK_MS - 1 })
    expect(acquire(fsView(w, 'A', { lockVanishes: true }))).toBe(true)
    expect(w.dir.get(LOCK)?.content).toContain(`pid=${PID}`)
  })

  it('非 EEXIST 的写失败（权限/只读盘）要抛出去 —— 静默当"有人在跑"就是把没跑说成跳过', () => {
    const fs = {
      writeFileSync() { throw err('EACCES') },
      readFileSync: () => OTHER,
      statSync: () => ({ mtimeMs: 0 }),
      rmSync: () => {},
      renameSync: () => {},
    }
    expect(() => acquire(fs)).toThrow(/EACCES/)
  })

  // ↓ 缺陷 1（J13 未关）：无条件 rmSync 的摘锁窗口。两条交错各自把另一个会话的**整轮取锁**
  //   塞进「本轮已判定陈旧、还没动手摘」这个窗口里，钉的是「两个会话都看到同一把陈旧锁 ⇒ 只有一个赢家」。
  it('两个会话都判定同一把陈旧锁过期：B 整轮插在 A 的 stat 之后 ⇒ 只有一个赢家', () => {
    const w = makeWorld({ held: true, mtimeMs: NOW - STALE_LOCK_MS - 1 })
    const winners: number[] = []
    // A 的 stat 已经读到「陈旧」，返回之前 B 把 write→EEXIST、stat→陈旧、回收、写锁整轮跑完
    let fired = false
    const fsB = fsView(w, 'B')
    const fsA = fsView(w, 'A', {
      beforeStatReturn: () => {
        if (fired) return
        fired = true
        if (acquire(fsB, PID_B)) winners.push(PID_B)
      },
    })
    if (acquire(fsA, PID)) winners.push(PID)
    expect(winners, `两个会话同时自认为持锁 ⇒ 两轮全量互踩端口与 db.sqlite3（调用序列：${w.calls.join(' | ')}）`)
      .toHaveLength(1)
    // 唯一赢家持有的必须是**自己的**锁；输家连现场都不许留下残骸
    expect(w.dir.get(LOCK)?.content).toContain(`pid=${winners[0]}`)
    expect([...w.dir.keys()].filter((k) => k !== LOCK)).toEqual([])
  })

  it('两个会话都判定同一把陈旧锁过期：B 整轮插在 A 的回收动作之前 ⇒ 只有一个赢家', () => {
    const w = makeWorld({ held: true, mtimeMs: NOW - STALE_LOCK_MS - 1 })
    const winners: number[] = []
    let fired = false
    // 复审探针给的原形状：A 判完陈旧 →（B 整轮跑完，锁此时是 B 的**活锁**）→ A 执行摘 → 摘掉的是 B 的锁
    const fsB = fsView(w, 'B')
    const fsA = fsView(w, 'A', {
      beforeBreak: () => {
        if (fired) return
        fired = true
        if (acquire(fsB, PID_B)) winners.push(PID_B)
      },
    })
    if (acquire(fsA, PID)) winners.push(PID)
    expect(winners, `B 的新锁被 A 摘掉 ⇒ 双方都自认为持锁（调用序列：${w.calls.join(' | ')}）`).toHaveLength(1)
    expect(holder(w), '锁的内容必须仍是赢家的 token').toBe(String(winners[0]))
    expect([...w.dir.keys()].filter((k) => k !== LOCK)).toEqual([])
  })

  // ↓ 缺陷 1 的释放半边：旧壳 finally 只看 lockHeld，不看文件里是谁的 pid。
  it('属主释放：摘掉自己写的那把锁', () => {
    const w = makeWorld()
    const fs = fsView(w, 'A')
    expect(acquire(fs)).toBe(true)
    expect(release(fs)).toBe(true)
    expect(w.dir.has(LOCK)).toBe(false)
  })

  it('非属主释放不得删别人的锁（哪怕自己的轮次正踩着 finally）', () => {
    const w = makeWorld({ held: true, mtimeMs: NOW - 60_000 }) // 别人 1 分钟前刚拿到的活锁
    const fs = fsView(w, 'A')
    expect(release(fs)).toBe(false)
    expect(w.dir.get(LOCK)?.content).toBe(OTHER)
    expect(w.calls.filter((c) => /\brm |rename /.test(c)), '不是自己的锁，连删的动作都不该发').toEqual([])
  })

  it('锁已经不在 ⇒ 释放不炸也不谎报成功', () => {
    const w = makeWorld()
    expect(release(fsView(w, 'A'))).toBe(false)
    expect(w.calls.filter((c) => /\brm /.test(c))).toEqual([])
  })

  it('陈旧时限仍是 4 小时（既有行为，改它要连着改 docs/reference/testing-gates.md §8）', () => {
    expect(STALE_LOCK_MS).toBe(4 * 60 * 60 * 1000)
  })

  // ↓ 三轮小项 ③：默认值 `pid = process.pid` 有两重错 —— 纯模块自己去读进程环境（判据核的立身之本
  //   就是「不碰环境」，同 nightlyResult 不读 rep.gate.hard），而且漏传时锁会写成 `pid=undefined`，
  //   于是 releaseLock 的 token 从此对不上：本轮摘不掉自己的锁，把现场留给下一轮去按陈旧回收。
  it('pid 是必填项：漏传就抛，模块不拿进程环境兜底', () => {
    const w = makeWorld()
    expect(() => acquireLock({ fs: fsView(w, 'A'), lockPath: LOCK, now: () => NOW })).toThrow(/pid/)
    expect(() => releaseLock!({ fs: fsView(w, 'A'), lockPath: LOCK })).toThrow(/pid/)
    // 抛之前一个 fs 调用都不该发：留下 pid=undefined 的锁比抛出来更糟（它会把下一轮挡在门外）
    expect(w.calls, '取锁/释放都必须在碰文件系统之前拒掉缺 pid 的调用').toEqual([])
    // 显式传 pid 仍照常工作（回归护栏：改判据不能把合法调用一起拒了）
    expect(acquire(fsView(w, 'A'))).toBe(true)
    expect(w.dir.get(LOCK)?.content).toContain(`pid=${PID}`)
  })

  it('判定核不读环境：模块代码里没有进程引用、也没有 fs 导入', () => {
    const MOD = readFileSync(
      new URL('../../e2e/helpers/nightly-orchestration.mjs', import.meta.url), 'utf8',
    )
    // 只判**代码**：注释里提一句"壳的 process.exit"是讲清分工，不是环境读取（不剥注释的话，
    // 这条断言会把后人写文档的动作也判成红，那种红没人会去修，只会被人加例外）。
    const code = MOD.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
    expect(code, '环境值（pid）只能由壳读并显式传进来：判据核读了进程环境就没人能在测试里复现它')
      .not.toMatch(/process\./)
    expect(code, 'fs 是注入进来的依赖（`{ fs, … }`），模块自己 import 就等于把 IO 焊回判据核')
      .not.toMatch(/node:fs/)
  })
})

describe('壳的前置顺序与收尾（scripts/e2e_nightly.mjs）', () => {
  const SRC = readFileSync(new URL('../../../scripts/e2e_nightly.mjs', import.meta.url), 'utf8')
  const body = SRC.slice(SRC.indexOf('function precheck'), SRC.indexOf('function backendLabels'))
  /** --report-only 这一段：从判旗到它自己 exit，中间不该有任何写盘 */
  const reportOnly = SRC.slice(SRC.indexOf('if (REPORT_ONLY)'), SRC.indexOf('function git('))

  it('解释器探针排在 npm run test:unit 之前 —— 缺 pytest 时 unit 一步都不跑', () => {
    const probe = SRC.indexOf('import pytest')
    const unit = SRC.indexOf("run('npm run test:unit')")
    expect(probe).toBeGreaterThan(-1)
    expect(unit).toBeGreaterThan(-1)
    expect(probe, 'pytest 探针必须先于 unit，否则解释器坏掉时那条 unit 红会被 SKIPPED 吞掉').toBeLessThan(unit)
  })

  it('锁不再归 precheck 管（由 acquireLock 独占获取）', () => {
    expect(body, 'precheck 只做端口/脏门：碰锁就会与 acquireLock 两处判据漂移').not.toMatch(/LOCK/)
  })

  // ↓ 三轮小项 ②：旧壳在**前置门之前**就 mkdirSync(outDir)，于是被端口/脏门/锁挡掉的轮次也在
  //   tasks/e2e-nightly/ 下留一个空目录 —— 与当初否掉「--dry-run 也建目录」用的是同一条理由。
  //   scratch 树实跑又往前推一步：连「取锁后立刻建」也还会给「解释器门没过」那轮留空目录，
  //   所以判据收到「目录只能由首次落盘建出来」这一条（看到目录 = 真跑过至少一档）。
  it('轮次目录只由首次落盘建出来：被门禁挡掉的轮次什么都不留', () => {
    const acquire = SRC.indexOf('lockHeld = acquireLock(')
    expect(acquire).toBeGreaterThan(-1)
    const mkdirs = [...SRC.matchAll(/fs\.mkdirSync\(outDir/g)].map((m) => m.index)
    expect(mkdirs, '只许有一处建轮次目录，且必须住在 logStage 里跟着首次写盘走').toHaveLength(1)
    const fnStart = SRC.indexOf('function logStage(')
    expect(mkdirs[0], '建 outDir 的那一句要在 logStage 体内').toBeGreaterThan(fnStart)
    expect(mkdirs[0]).toBeLessThan(SRC.indexOf('\n}', fnStart))
    expect(mkdirs[0], '取锁之前建 outDir ⇒ SKIPPED 轮留下空目录，读的人以为跑过一轮').toBeGreaterThan(acquire)
    expect(SRC, '按需建目录时给 recursive，运行中途目录被外部清掉也不至于把日志整段丢了')
      .toMatch(/fs\.mkdirSync\(outDir, \{ recursive: true \}\)/)
    expect(
      SRC.slice(SRC.indexOf('let skip = DRY'), acquire),
      'precheck 与取锁这两步之间不许有轮次级落盘动作',
    ).not.toMatch(/outDir/)
    // 反向门（同样是 scratch 树实跑踩到的）：锁就住在 tasks/e2e-nightly/ 里，父目录不存在时 `wx` 写锁
    // 直接抛 ENOENT —— 崩在前置门之前，比留个空目录糟得多，所以父目录仍要在取锁前建好。
    const rootMkdir = SRC.indexOf('fs.mkdirSync(OUT_ROOT')
    expect(rootMkdir, '取锁前必须建出放锁的父目录，否则门禁之前就崩').toBeLessThan(acquire)
    expect(SRC.slice(Math.max(0, rootMkdir - 30), rootMkdir), '父目录也只给真跑建（--dry-run 什么都不动）')
      .toMatch(/if \(!DRY\)/)
  })

  it('壳把 pid 显式传给两个锁函数（模块不再自己兜底）', () => {
    expect(SRC, '取锁不传 pid ⇒ 模块抛（这是要的），所以壳必须自己读进程再传').toMatch(
      /acquireLock\(\{ fs, lockPath: LOCK, pid: process\.pid \}\)/,
    )
    expect(SRC, '释放不传 pid ⇒ finally 抛在收尾，比不释放更难查').toMatch(
      /if \(lockHeld\) releaseLock\(\{ fs, lockPath: LOCK, pid: process\.pid \}\)/,
    )
  })

  it('finally 走 releaseLock（验属主），不再直接 rmSync', () => {
    expect(SRC, '释放必须交给验 pid 的 releaseLock').toMatch(/if \(lockHeld\) releaseLock\(/)
    expect(SRC, '直接 rmSync(LOCK) 会把正在跑的那轮现场清掉').not.toMatch(/lockHeld\) fs\.rmSync/)
  })

  it('nightlyResult 的调用点显式传 hardCount（默认 0 会让硬门槛那一臂悄悄失效）', () => {
    expect(SRC).toMatch(/hardCount: hard\.length/)
  })

  // ↓ 三轮主项 ①：三档全文**各档跑完立刻追加**。缺陷 ④ 的修法（把 unit 段也写进 run.log）只在
  //   「脚本能跑到最后一步」时成立，而 lessons 2026-10-13/14 记的失败形状恰恰是**崩在池档中途**
  //   （挂死 / vite preview 退出后整片拒连）—— 攒到 T3 之后一次 writeFileSync，三档全随进程没了，
  //   等于第 ④ 条白修。下面钉的是「unit 段在 T3 开跑之前就已落盘」这个次序，一次写回旧形状就红。
  it('unit 档的输出进同一份 run.log，且三段是各档跑完立刻追加（不是 T3 之后一次写）', () => {
    expect(SRC, 'run.log 只留 T1/T3 ⇒ 末尾一句 FAILED 没人知道是 unit 报的').toMatch(/unit\.output/)
    const unitRun = SRC.indexOf("run('npm run test:unit')")
    const t1Run = SRC.indexOf('run(`python manage.py test')
    const t3Run = SRC.indexOf('run(`node scripts/e2e_pool.mjs')
    expect([unitRun, t1Run, t3Run].every((i) => i > -1), '三档的 run() 调用点都要在壳里找得到').toBe(true)
    const calls = [...SRC.matchAll(/^ {4,}logStage\(/gm)].map((m) => m.index)
    expect(calls, '三档各一次落盘调用（一次 writeFileSync 写完三段 = 崩在中途时三档全丢）').toHaveLength(3)
    expect(calls[0]).toBeGreaterThan(unitRun)
    expect(calls[0], 'unit 段必须在 T1 开跑之前就落盘').toBeLessThan(t1Run)
    expect(calls[1]).toBeGreaterThan(t1Run)
    expect(calls[1], 'T1 段必须在 T3（池）开跑之前就落盘').toBeLessThan(t3Run)
    expect(calls[2]).toBeGreaterThan(t3Run)
    // 每段写的必须是**自己那一档**的 status/output，抄错档等于伪造归因
    for (const [i, key] of ['unit', 't1', 't3'].entries()) {
      expect(SRC.slice(calls[i], calls[i] + 160), `${key} 段落盘的是自己的退出码与全文`)
        .toMatch(new RegExp(`${key}\\.status,\\s*${key}\\.output`))
    }
    expect(SRC, '追加写（appendFileSync），不是覆盖写；段头由首次落盘时建').toMatch(
      /fs\.appendFileSync\(\s*runLogFile/,
    )
  })

  it('末尾结论行 RESULT:：写完成果表之后、process.exit 之前打印', () => {
    const call = SRC.lastIndexOf('printConclusion(')
    expect(call, '不打 RESULT: 结论行就是违反 §1/§8「判绿取末尾结论行」').toBeGreaterThan(-1)
    expect(call, '结论行要排在 LATEST.md 之后，任何 tail -N 都还在窗口里')
      .toBeGreaterThan(SRC.indexOf("path.join(OUT_ROOT, 'LATEST.md')"))
    expect(call, '结论行必须是最后打印的一行').toBeLessThan(SRC.lastIndexOf('process.exit('))
  })

  it('--dry-run / --report-only 什么都不写、也不判绿', () => {
    expect(SRC, '干跑打 RESULT: PASSED 就是凭空造一轮绿').toMatch(/printConclusion\('DRY-RUN'/)
    expect(SRC, '复盘既有产物同样没有四档退出码，结论行必须自带 REPORT-ONLY 标记')
      .toMatch(/printConclusion\('REPORT-ONLY'/)
    expect(reportOnly, '--report-only 里出现写盘就是在给时间序列掺假轮次').not.toMatch(/writeFileSync|mkdirSync/)
  })

  // ↓ 三轮小项 ⑤：崩池轮 gateBreaches() 直接返回 []，与「判过、零违反」同形。复盘产物时打印
  //   `hard=0` 会被读成「没有硬门槛问题」，而它其实是「这一维压根没判」。缺档报 - 的规矩
  //   （printConclusion 里 null ⇒ '-'）必须同样用在 hard 上。
  it('复盘 VOID 产物时 hard 报 -（未判），不报 0（0 会被读成"零违反"）', () => {
    expect(reportOnly, '崩池轮的 hard 必须是 null ⇒ 打印成 -，不是 0').toMatch(/isVoided\(rep\) \? null :/)
  })
})
