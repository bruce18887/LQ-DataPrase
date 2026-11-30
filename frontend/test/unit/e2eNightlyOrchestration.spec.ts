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
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as orch from '../../e2e/helpers/nightly-orchestration.mjs'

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
    // 一份**真有硬门槛违反**的产物（specs 900 > 660、flaky 9 > 5）：漏传 hardCount 时旧实现判 PASSED
    const breach = { ...measured, specs: 900, stats: { unexpected: 0, flaky: 9 } }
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

  it('锁不再归 precheck 管（由 acquireLock 独占获取），产物目录只在真跑时建', () => {
    expect(body, 'precheck 只做端口/脏门：碰锁就会与 acquireLock 两处判据漂移').not.toMatch(/LOCK/)
    expect(SRC).toMatch(/if \(!DRY\) fs\.mkdirSync\(outDir/)
  })

  it('finally 走 releaseLock（验属主），不再直接 rmSync', () => {
    expect(SRC, '释放必须交给验 pid 的 releaseLock').toMatch(/if \(lockHeld\) releaseLock\(\{ fs, lockPath: LOCK \}\)/)
    expect(SRC, '直接 rmSync(LOCK) 会把正在跑的那轮现场清掉').not.toMatch(/lockHeld\) fs\.rmSync/)
  })

  it('nightlyResult 的调用点显式传 hardCount（默认 0 会让硬门槛那一臂悄悄失效）', () => {
    expect(SRC).toMatch(/hardCount: hard\.length/)
  })

  it('unit 档的输出也进同一份 run.log —— 只因 unit 红的轮次要事后归因', () => {
    expect(SRC, 'run.log 只留 T1/T3 ⇒ 末尾一句 FAILED 没人知道是 unit 报的').toMatch(/unit\.output/)
    const log = SRC.slice(SRC.indexOf("path.join(outDir, 'run.log')"), SRC.indexOf('if (DRY) {'))
    expect(log).toMatch(/unit\.status/)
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
})
