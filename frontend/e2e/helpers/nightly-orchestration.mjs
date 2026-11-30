// frontend/e2e/helpers/nightly-orchestration.mjs
// 夜跑的**编排判据**：结论怎么定、锁怎么拿。分工同 scripts/e2e_affected.mjs + scripts/affected-rules.mjs ——
// 判据放这里才能被 vitest 钉住（test/unit/e2eNightlyOrchestration.spec.ts），
// scripts/e2e_nightly.mjs 只留 subprocess 与落盘那层壳。
//
// 为什么非要搬出来（1.0 复审 G2/J13/J15）：原判据活在壳的顺序流程里，
// 「漏看 T3 退出码」「锁的 existsSync→写 两步被并发穿过」「崩池轮按 rep.voidInfra 判而池写的是 verdict」
// 三处都能悄悄跑绿，改一次顺序没人发现。

// 退化阈值与 VOID 判据只在 nightly-gates.mjs 一份，这里不写第二个数。
import { isVoided } from './nightly-gates.mjs'

/** 陈旧锁时限：超过它就当作上一轮的崩溃残留摘掉（既有行为，docs/reference/testing-gates.md §8 记着这条）。 */
export const STALE_LOCK_MS = 4 * 60 * 60 * 1000

/**
 * 一轮夜跑的结论。fail-closed：只要有任何一档该跑而没跑成/跑出非零，就不许落到 PASSED。
 *
 * 判定顺序（每一步都是被踩过的坑，不是风格）：
 * 1. `pytestStatus !== 0` ⇒ **SKIPPED**：解释器不过关时后面一步都不该跑（跳过不是失败）。
 *    排在 unit 红之前，是为了让「环境不合格」不会被记成产品回归。
 * 2. unit / T1 非零 ⇒ **FAILED**：这两档的证据与 T3 是否崩池无关，先落红，别被 VOID 遮掉。
 * 3. `isVoided(rep)` ⇒ **VOID-INFRA**：排在 `t3Status` 之前，因为**池为崩池轮给的退出码就是 3**
 *    （`poolExitCode`：崩池 > 真红 > 硬门槛），照「状态非零先判红」的顺序写，VOID 这条分支永远不会命中，
 *    时间序列里就再也看不到「请重跑」那一行。VOID 仍是非零退出（见壳的 process.exit），不会因此放行。
 * 4. `rep` 缺失 ⇒ **FAILED**：T3 报零却没有 merged.json 可复盘，等于什么都没测（不许绿）。
 * 5. `t3Status` 非零或 `hardCount > 0` ⇒ **FAILED**，否则 PASSED。
 *
 * `hardCount` 由调用方按 `gateBreaches(rep, slots).filter(b => b.hard)` 现算。
 * **不读产物自带的 `rep.gate.hard`**：那是池对「自己这一轮」的判级，非全量轮（`--only-slot`、给了文件表）
 * 会整条留空，拿它当夜跑的结论就是让被检者自己填检查表。
 *
 * @param {{unitStatus?: number|null, pytestStatus?: number, t1Status?: number|null,
 *          t3Status?: number|null, rep?: object|null, hardCount?: number}} p
 * @returns {'SKIPPED'|'FAILED'|'VOID-INFRA'|'PASSED'}
 */
export function nightlyResult({ unitStatus, pytestStatus, t1Status, t3Status, rep, hardCount = 0 }) {
  if (pytestStatus !== 0) return 'SKIPPED'
  if (unitStatus !== 0 || t1Status !== 0) return 'FAILED'
  if (isVoided(rep)) return 'VOID-INFRA'
  if (!rep || t3Status !== 0) return 'FAILED'
  return hardCount > 0 ? 'FAILED' : 'PASSED'
}

/**
 * 独占获取 `e2e-nightly.lock`。
 *
 * 原子性只来自 `{ flag: 'wx' }`（O_CREAT|O_EXCL）：旧写法先 `fs.existsSync(LOCK)` 再 `writeFileSync(LOCK)`，
 * 两个会话能在两步之间同时判定「没锁」，于是同一天两轮全量互踩端口与 db.sqlite3 —— 而夜跑正是
 * 那个「与别人的会话共享同一份工作区」的无人值守轮次。
 * 陈旧锁（>4h）先摘再抢，**摘与抢之间仍按 wx 判**：被别人抢先就 EEXIST ⇒ 让位（返回 false），
 * 绝不覆盖别人的锁。
 *
 * 非 EEXIST 的写失败（只读盘、权限）一律抛：把它当成「已有轮次在跑」会把「没跑成」打印成一次合法跳过。
 *
 * @param {{fs: object, lockPath: string, staleMs?: number, now?: () => number, pid?: number}} deps
 * @returns {boolean} true = 锁归本轮
 */
export function acquireLock({ fs, lockPath, staleMs = STALE_LOCK_MS, now = Date.now, pid = process.pid }) {
  const writeLock = () =>
    fs.writeFileSync(lockPath, `${new Date(now()).toISOString()} pid=${pid}\n`, { flag: 'wx' })
  try {
    writeLock()
    return true
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
    let ageMs
    try {
      ageMs = now() - fs.statSync(lockPath).mtimeMs
    } catch (statError) {
      if (statError.code !== 'ENOENT') throw statError
      ageMs = staleMs // 别人在这一瞬间自己清了锁 ⇒ 当陈旧处理，交给下面的独占写定胜负
    }
    if (ageMs < staleMs) return false
    fs.rmSync(lockPath, { force: true })
    try {
      writeLock()
      return true
    } catch (retryError) {
      if (retryError.code === 'EEXIST') return false
      throw retryError
    }
  }
}
