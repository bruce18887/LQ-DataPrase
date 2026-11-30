// frontend/test/unit/e2eNightlyOrchestration.spec.ts
// T2：夜跑的**编排判据**（结论怎么定、锁怎么拿）。1.0 复审 G2/J13/J15 三条假绿逐个钉死：
// ① unit/T1/T3 的退出码必须进结论（旧壳完全没看 T3，且解释器不过关时把已跑出的 unit 红丢掉）；
// ② 锁必须**独占创建**（旧壳 existsSync→writeFileSync 两步，两个会话能同时过）；
// ③ 崩池轮必须走 isVoided（旧 --report-only 只看 rep.voidInfra，池写的字段是 verdict ⇒ 塌方轮被打印成"不判 DEGRADED"）。
// 判据本体住 frontend/e2e/helpers/nightly-orchestration.mjs，阈值仍只在 nightly-gates.mjs 一份。
// IO 壳 scripts/e2e_nightly.mjs 按约定不写自动化覆盖（用 --dry-run 自证），但**前置顺序**本身就是契约，
// 所以文件末了钉一条源码顺序断言（同 elementPlusUsage.spec 钉 main.ts 导入顺序的先例）。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { STALE_LOCK_MS, acquireLock, nightlyResult } from '../../e2e/helpers/nightly-orchestration.mjs'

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
})

describe('acquireLock：独占创建，陈旧才回收', () => {
  const NOW = 1_800_000_000_000
  const PID = 4242

  /** 只实现 acquireLock 用到的那三个 fs 调用，锁状态放在 st 里可断言 */
  function fakeLockFs(o: { held?: boolean; mtimeMs?: number; stealAfterRemove?: boolean } = {}) {
    const st = {
      held: !!o.held,
      content: o.held ? 'other-session pid=999999\n' : '',
      mtimeMs: o.mtimeMs ?? 0,
    }
    const err = (code: string) => Object.assign(new Error(code), { code })
    const fs = {
      // flag:'wx' = 独占创建，存在即 EEXIST —— 原子性的全部来源
      writeFileSync(_p: string, data: string, opts: { flag?: string }) {
        if (opts?.flag !== 'wx') throw new Error('非独占写：锁可以被别人的轮次覆盖')
        if (st.held) throw err('EEXIST')
        st.held = true
        st.content = data
        st.mtimeMs = NOW
      },
      statSync() {
        if (!st.held) throw err('ENOENT')
        return { mtimeMs: st.mtimeMs }
      },
      rmSync() {
        st.held = false
        // 模拟「我们摘掉陈旧锁到重写之间，另一个会话先抢到了」
        if (o.stealAfterRemove) {
          st.held = true
          st.content = 'other-session pid=999999\n'
          st.mtimeMs = NOW
        }
      },
    }
    return { fs, st }
  }

  const getLock = (fs: object) => acquireLock({
    fs, lockPath: 'tasks/e2e-nightly/e2e-nightly.lock', pid: PID, now: () => NOW,
  })

  it('没有锁时独占写下自己的 pid', () => {
    const { fs, st } = fakeLockFs()
    expect(getLock(fs)).toBe(true)
    expect(st.content).toContain(`pid=${PID}`)
  })

  it('4 小时内的别人的锁：判假并且**原样不动**（旧壳读到没锁就 writeFileSync，无 wx）', () => {
    const { fs, st } = fakeLockFs({ held: true, mtimeMs: NOW - 60_000 })
    expect(getLock(fs)).toBe(false)
    expect(st.content).toBe('other-session pid=999999\n')
  })

  it('超过 4 小时的陈旧锁视为上一轮崩溃残留，回收后归自己', () => {
    const { fs, st } = fakeLockFs({ held: true, mtimeMs: NOW - STALE_LOCK_MS - 1 })
    expect(getLock(fs)).toBe(true)
    expect(st.content).toContain(`pid=${PID}`)
  })

  it('回收窗口里被别人抢走 ⇒ 让位，绝不覆盖对方的锁', () => {
    const { fs, st } = fakeLockFs({ held: true, mtimeMs: NOW - STALE_LOCK_MS - 1, stealAfterRemove: true })
    expect(getLock(fs)).toBe(false)
    expect(st.content).toBe('other-session pid=999999\n')
  })

  it('锁在 stat 之前消失了（别人刚清）⇒ 不崩，按陈旧处理再抢一次', () => {
    const st = { held: true, content: 'other-session pid=999999\n' }
    const err = (code: string) => Object.assign(new Error(code), { code })
    const fs = {
      writeFileSync(_p: string, data: string, opts: { flag?: string }) {
        if (opts?.flag !== 'wx') throw new Error('非独占写')
        if (st.held) throw err('EEXIST')
        st.content = data
      },
      statSync() { throw err('ENOENT') },
      rmSync() { st.held = false },
    }
    expect(getLock(fs)).toBe(true)
    expect(st.content).toContain(`pid=${PID}`)
  })

  it('非 EEXIST 的写失败（权限/只读盘）要抛出去 —— 静默当"有人在跑"就是把没跑说成跳过', () => {
    const fs = {
      writeFileSync() { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) },
      statSync: () => ({ mtimeMs: 0 }),
      rmSync: () => {},
    }
    expect(() => getLock(fs)).toThrow(/EACCES/)
  })

  it('陈旧时限仍是 4 小时（既有行为，改它要连着改 docs/reference/testing-gates.md §8）', () => {
    expect(STALE_LOCK_MS).toBe(4 * 60 * 60 * 1000)
  })
})

describe('壳的前置顺序（scripts/e2e_nightly.mjs）', () => {
  const SRC = readFileSync(new URL('../../../scripts/e2e_nightly.mjs', import.meta.url), 'utf8')
  const body = SRC.slice(SRC.indexOf('function precheck'), SRC.indexOf('function backendLabels'))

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
})
