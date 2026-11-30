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
 *    ↑ 这条序是契约：崩池轮照样可能同时有一条真 unit 红，被 VOID 遮掉就是假绿
 *      （钉在 e2eNightlyOrchestration.spec「VOID 排在 unit/T1 之后」那条）。
 * 3. `isVoided(rep)` ⇒ **VOID-INFRA**：排在 `t3Status` 之前，因为**池为崩池轮给的退出码就是 3**
 *    （`poolExitCode`：崩池 > 真红 > 硬门槛），照「状态非零先判红」的顺序写，VOID 这条分支永远不会命中，
 *    时间序列里就再也看不到「请重跑」那一行。VOID 仍是非零退出（见壳的 process.exit），不会因此放行。
 * 4. `rep` 缺失 ⇒ **FAILED**：T3 报零却没有 merged.json 可复盘，等于什么都没测（不许绿）。
 * 5. `t3Status` 非零或 `hardCount > 0` ⇒ **FAILED**，否则 PASSED。
 *
 * `hardCount` 由调用方按 `gateBreaches(rep, slots).filter(b => b.hard)` 现算，**必填**：
 * 给它默认值 0 等于把第 5 步的硬门槛那一臂做成「不传就当没违反」—— 复审实测
 * `nightlyResult({pytestStatus:0,unitStatus:0,t1Status:0,t3Status:0,rep:<真有硬门槛>})` 会返回 PASSED。
 * 现在缺数就抛：无人值守的夜里抛出来是非零退出（fail-closed），悄悄判绿才是事故。
 * **不读产物自带的 `rep.gate.hard`**：那是池对「自己这一轮」的判级，非全量轮（`--only-slot`、给了文件表）
 * 会整条留空，拿它当夜跑的结论就是让被检者自己填检查表。
 *
 * @param {{unitStatus?: number|null, pytestStatus?: number, t1Status?: number|null,
 *          t3Status?: number|null, rep?: object|null, hardCount: number | undefined}} p
 *          —— `hardCount` 这个键**必须出现**（值必须是 ≥0 的有限数，否则抛）：类型面写 `| undefined`
 *          只为了让 T2 能构造"漏传"这个反例，运行时它一样被拒。
 * @returns {'SKIPPED'|'FAILED'|'VOID-INFRA'|'PASSED'}
 */
export function nightlyResult({ unitStatus, pytestStatus, t1Status, t3Status, rep, hardCount }) {
  if (typeof hardCount !== 'number' || !Number.isFinite(hardCount) || hardCount < 0) {
    throw new TypeError(
      `nightlyResult: hardCount 必须是 ≥0 的数（本轮硬门槛条数），收到 ${JSON.stringify(hardCount)}`
        + ' —— 缺它就等于把硬门槛那一臂关掉',
    )
  }
  if (pytestStatus !== 0) return 'SKIPPED'
  if (unitStatus !== 0 || t1Status !== 0) return 'FAILED'
  if (isVoided(rep)) return 'VOID-INFRA'
  if (!rep || t3Status !== 0) return 'FAILED'
  return hardCount > 0 ? 'FAILED' : 'PASSED'
}

/** 锁文件的内容就是它的身份证：释放与回收都靠这行 token 判归属。 */
const lockContent = (pid, now) => `${new Date(now).toISOString()} pid=${pid}\n`
/** 归属标记带上行尾换行，`pid=424` 就再也匹配不上 `pid=4242` 的锁。 */
const ownerTag = (pid) => `pid=${pid}\n`

/**
 * 独占获取 `e2e-nightly.lock`。
 *
 * 原子性只来自 `{ flag: 'wx' }`（O_CREAT|O_EXCL）：旧写法先 `fs.existsSync(LOCK)` 再 `writeFileSync(LOCK)`，
 * 两个会话能在两步之间同时判定「没锁」，于是同一天两轮全量互踩端口与 db.sqlite3 —— 而夜跑正是
 * 那个「与别人的会话共享同一份工作区」的无人值守轮次。
 * 非 EEXIST 的写失败（只读盘、权限）一律抛：把它当成「已有轮次在跑」会把「没跑成」打印成一次合法跳过。
 *
 * 陈旧锁（>4h，见 `STALE_LOCK_MS`）走 `breakStale()` 回收 —— **不是无条件 rmSync**（1.0 复审 J13 回炉）：
 * 先摘再写之间有个窗口，A 摘完还没写时 B 的 stat 早已判过「陈旧」，B 的 rmSync 会把 A **刚写下的新锁**
 * 删掉，于是两边都自认为持锁（`wx` 救不了，因为失败模式是删别人的锁，不是覆盖）。用例
 * `两个会话都判定同一把陈旧锁过期…` 用注入的假 fs 把这个交错钉住了，修前实测两个赢家。
 *
 * @param {{fs: object, lockPath: string, staleMs?: number, now?: () => number, pid?: number}} deps
 * @returns {boolean} true = 锁归本轮
 */
export function acquireLock({ fs, lockPath, staleMs = STALE_LOCK_MS, now = Date.now, pid = process.pid }) {
  const writeLock = () => fs.writeFileSync(lockPath, lockContent(pid, now()), { flag: 'wx' })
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
    // 回收失败（挪到手的其实是别人的活锁）⇒ 让位，绝不与赢家抢同一份现场
    if (!breakStale({ fs, lockPath, staleMs, now, pid })) return false
    try {
      writeLock()
      return true
    } catch (retryError) {
      if (retryError.code === 'EEXIST') return false
      throw retryError
    }
  }
}

/**
 * 原子地把一把已判陈旧的锁挪出场，返回 false = 挪到手才发现它是**活锁**，已原样放回、本轮让位。
 *
 * 为什么是 rename 而不是 rm：`rename(LOCK, LOCK.stale-…)` 只有一个能成功，输家拿到 ENOENT，
 * 接下来它的 `wx` 写撞在赢家的新锁上 ⇒ EEXIST ⇒ 让位；全程没有任何一刻把锁文件"删空"，
 * 也就没有"别人在这个空档里建锁、我随后把新锁删掉"的窗口。
 * 为什么还要**挪完再验一次 mtime**：判陈旧用的那次 stat 早已过期 —— 我 stat 完之后别人才拿到锁，
 * 我这次 rename 挪走的就是它的活锁。mtime 跟着 inode 走，挪完再 stat 那个残骸，才第一次拿到
 * 「我手里这份证据对应的那个文件」的真实年龄；是活锁就放回原处（放回也用 `wx`，
 * 空档里已有人建锁就让它继续持有），不是自己的就不该动它。
 * 残留窗口（读到写之间被第三方插入）在纯文件系统上没有零窗口的解；这里把窗口压到一次 rename 之内，
 * 并且要求「赢家必须是 wx 独占创建成功的那一个」。
 */
function breakStale({ fs, lockPath, staleMs, now, pid }) {
  const moved = `${lockPath}.stale-${pid}-${now()}`
  try {
    fs.renameSync(lockPath, moved)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    return true // 锁已经被别人挪走/清掉 ⇒ 没什么要摘的，交给下面的独占写定胜负
  }
  let movedAge
  try {
    movedAge = now() - fs.statSync(moved).mtimeMs
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    return true // 残骸在挪走后又消失了
  }
  if (movedAge < staleMs) {
    // 挪错手了：这是别人刚拿到的活锁。原样放回（`wx` ⇒ 已有主就让位），并且绝不声明自己持锁。
    try {
      fs.writeFileSync(lockPath, fs.readFileSync(moved, 'utf-8'), { flag: 'wx' })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
    fs.rmSync(moved, { force: true })
    return false
  }
  fs.rmSync(moved, { force: true }) // 确认是上一轮的崩溃残留才清
  return true
}

/**
 * 只摘自己那一把锁。
 *
 * 旧壳的 `finally` 是 `if (lockHeld) fs.rmSync(LOCK, {force:true})`：`lockHeld` 只说明**当时**拿到了，
 * 不说明**此刻**还归自己 —— 一轮跑到 4 小时以上、或上一轮的陈旧回收插进来，`rmSync` 摘的就是
 * 别人正在持有的锁（与缺陷 1 同一个根：把"我拿过"当成"这是我的"）。
 * 所以释放前把文件读回来对 token：对不上就原样留着，让别人继续受这把锁的保护。
 * 残留的读-删窗口只在「别人已把我的锁判成陈旧并回收」这种 4 小时尺度的场景里存在，如实记在这里。
 *
 * @param {{fs: object, lockPath: string, pid?: number, token?: string}} deps
 * @returns {boolean} true = 摘掉的是本轮自己的锁
 */
export function releaseLock({ fs, lockPath, pid = process.pid, token = ownerTag(pid) }) {
  let current
  try {
    current = fs.readFileSync(lockPath, 'utf-8')
  } catch (e) {
    if (e.code === 'ENOENT') return false // 已经没锁了：无事可做，也不算成功
    throw e
  }
  if (!current.includes(token)) return false // 不是本轮写的 ⇒ 一个字都不碰
  fs.rmSync(lockPath, { force: true })
  return true
}
