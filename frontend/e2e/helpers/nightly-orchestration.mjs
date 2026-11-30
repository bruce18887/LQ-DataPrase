// frontend/e2e/helpers/nightly-orchestration.mjs
// 夜跑的**编排判据**：结论怎么定、锁怎么拿。分工同 scripts/e2e_affected.mjs + scripts/affected-rules.mjs ——
// 判据放这里才能被 vitest 钉住（test/unit/e2eNightlyOrchestration.spec.ts），
// scripts/e2e_nightly.mjs 只留 subprocess 与落盘那层壳。
//
// 为什么非要搬出来（1.0 复审 G2/J13/J15）：原判据活在壳的顺序流程里，
// 「漏看 T3 退出码」「锁的 existsSync→写 两步被并发穿过」「崩池轮按 rep.voidInfra 判而池写的是 verdict」
// 三处都能悄悄跑绿，改一次顺序没人发现。2026-11-30 再加两条同族的：`--report-only` 按**文件名**判产物形状
// ⇒ 产物改个名字就换一套解析器、退化成 `specs=0 不判 DEGRADED`（见 `detectReportShape`）；
// 以及形状认得出但零用例证据的产物同样被打印成"没毛病"（见 `describeEvidenceGap`）。

// 退化阈值与 VOID 判据只在 nightly-gates.mjs 一份，这里不写第二个数。
import { isVoided } from './nightly-gates.mjs'

/**
 * 陈旧锁时限：超过它就当作上一轮的崩溃残留摘掉（既有行为，docs/reference/testing-gates.md §8 记着这条）。
 *
 * ⚠ **没有租约/心跳**：持锁的一轮不会定期续期，所以一轮真跑超过 4 小时，锁就按策略失效，
 * 下一轮有权把它当崩溃残留摘掉再开跑（要续期就得在判定核里塞计时器与第二个进程读得到的状态，
 * 与收益不成比例，这里不做）。真正会互相踩现场的重叠是「上一轮还活着、但才跑了几十分钟」这种
 * **4 小时以内**的形状 —— 那由壳的端口前置门（`portsBusy()` 探 8000/3000 与整段 slot 端口块）拦住：
 * 两轮全量不可能同时占住同一批端口，锁只是第二道门。
 */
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

/**
 * 池的 merged.json 恒定写的判别字段（键 → 类型）。取自 `pool-core.mergeRunStats()` 的返回再叠池补的
 * 字段：`specs / passCount / passMs / wallMs / stats / setupSpecs / skips / perSpecMs / efficiency / slots`
 * 恒定有，`verdict / health / recheck / gate` 是后来才加的（2026-10-15 那几轮的产物就没有）
 * ⇒ **不能拿它们当判别条件**，否则历史轮次会被拒判。Playwright 的 JSON reporter 顶层一个都不写这三个键。
 */
export const MERGED_MARKERS = { specs: 'number', passCount: 'number', wallMs: 'number' }

/**
 * Playwright JSON reporter 的判别字段（`slotN.results.json` 与旧串行 `results.json` 同一顶层键集：
 * `config / suites / errors / stats`）。池产物没有 `suites`，所以两侧标记天然互斥。
 */
export const RESULTS_MARKERS = { suites: 'array', stats: 'object' }

const matchesMarkers = (json, markers) =>
  Object.entries(markers).every(([key, kind]) => {
    if (!Object.prototype.hasOwnProperty.call(json, key)) return false
    const v = json[key]
    if (kind === 'array') return Array.isArray(v)
    if (kind === 'object') return v !== null && typeof v === 'object'
    return typeof v === kind
  })

/**
 * 认产物形状：**只看解析出来的内容，不看文件名**。
 *
 * 为什么非要改（2026-11-30 复审建 VOID 现场时撞出）：旧 `--report-only` 写的是
 * `reportPath.replace(/\\/g, '/').endsWith('/merged.json') ? parseMerged : parseReport` ——
 * 于是把**池产物换个名字**存盘（复现崩池轮、或把某轮另存成 `pool-round.json` 时最容易撞上）就走
 * `parseReport` 那条：`suites` 不存在 ⇒ `specs=0`、`verdict` 被丢掉 ⇒ 打印「不判 DEGRADED · hard=0」，
 * 一场真有两条硬门槛（用例数 730 > 720、flake 6 > 5）的轮次被读成"没毛病"。这与 J15 是同族假绿，
 * 而且更坏：文件名是**人手里的旋钮**，改个名字就能关掉整条退化判据。
 *
 * fail-closed 的三档返回：`unknown` 既包括"两个形状都不像"（空对象、数组、只有键名没有类型、
 * 手工拼的桩），也包括"两个都像"（形状自相矛盾）。调用方拿到 unknown 必须**拒判**并报非绿 ——
 * 退回任何一个默认解析器都是重新引入上面那条假绿。
 *
 * @param {unknown} json 已经 `JSON.parse` 过的产物（本函数不碰 fs：判定核不做 IO）
 * @returns {'merged' | 'results' | 'unknown'}
 */
export function detectReportShape(json) {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return 'unknown'
  const merged = matchesMarkers(json, MERGED_MARKERS)
  const results = matchesMarkers(json, RESULTS_MARKERS)
  if (merged && results) return 'unknown' // 形状矛盾 ⇒ 不知道手里是什么，别猜
  if (merged) return 'merged'
  if (results) return 'results'
  return 'unknown'
}

/** 给人看的「我只认这两种形状」说明（壳拒判那行用它把缺的字段报清楚，避免第二处复制键名）。 */
export function describeReportShapes() {
  const one = (name, markers) =>
    `${name} = ${Object.entries(markers).map(([k, t]) => `${k}:${t}`).join(' + ')}`
  return [one('池 merged.json', MERGED_MARKERS), one('Playwright results.json', RESULTS_MARKERS)].join(' ｜ ')
}

/**
 * Playwright `stats` 里代表「这条用例有过结局」的计数桶。`startTime / duration` 是**计时**字段，
 * 一轮什么都没跑也照样非零，拿它们当证据就等于「什么都没判，却判成了有证据」。
 * 这里只列字段名、不含任何阈值：本判据问的是「零 vs 非零」，「够不够多」仍只在 nightly-gates.mjs 判。
 */
export const STATS_COUNT_KEYS = ['expected', 'unexpected', 'flaky', 'skipped', 'orphaned']

/** 套件树里的 spec 条目数 —— 与壳的 `parseReport()` 同口径（一条 file::title 记 1，递归 `suites`）。 */
function countSpecEntries(suites) {
  let n = 0
  const walk = (node) => {
    if (Array.isArray(node?.specs)) n += node.specs.length
    for (const c of Array.isArray(node?.suites) ? node.suites : []) walk(c)
  }
  for (const s of Array.isArray(suites) ? suites : []) walk(s)
  return n
}

/**
 * 「形状认得出」与「这份产物带不带用例证据」是两个问题（2026-11-30 GATE-2 余项 ②）：
 * 一份 `suites: []` + 一个 stats 对象的 Playwright 报告**合法地**判成 results，内容里却一条用例都没跑，
 * 旧通路接着打印「specs=0 · 不判 DEGRADED · hard=0」并以 0 退出 —— 一条判据都没跑，输出与干净轮同形。
 * 这与 unknown 是同一族「把这一维没判说成零违反」，区别只在形状这次是对的，所以 `detectReportShape` 拦不住。
 *
 * 池侧对同一形状早有地板（`pool-core.classifySlotHealth` 的 `specs === 0 ⇒ INFRA`、`planGuard` 的
 * 「0 计划 = 没有计划」，理由原话是「一轮什么都没测不能算一次测量」），`--report-only` 这条通路没有 ⇒ 补在这里。
 * **不复用那两个函数**：它们判的是池自己派生出来的**逐 slot 计数**（`{specs, unexpected, refusedCount}`），
 * 这里判的是落盘产物的**原始树**（Playwright 的 `suites/stats`，或池 merged 顶层的 `specs`），输入不同；
 * 而且判定核去依赖池内核，会把复盘通路绑死在池的演进上（池那份正被别的工作改动）。
 *
 * 返回 '' = 带证据；返回字符串 = 缺哪一样（给壳的拒判行用，别让操作者猜）。
 *
 * @param {unknown} json 已经 `JSON.parse` 过的产物（本函数不碰 fs）
 * @param {'merged' | 'results' | 'unknown'} shape `detectReportShape()` 的结果
 * @returns {string} '' = 有证据可判
 */
export function describeEvidenceGap(json, shape) {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return '产物不是对象'
  const j = /** @type {Record<string, any>} */ (json)
  if (shape === 'merged') {
    // 池恒定写 specs:number（见 MERGED_MARKERS），0 只出现在崩池轮/空跑轮 ⇒ 与 classifySlotHealth 同判
    return Number.isFinite(j.specs) && j.specs > 0 ? '' : `specs=${JSON.stringify(j.specs)}`
  }
  if (shape !== 'results') return '形状未定' // unknown 由调用方先拒；在这里兜底等于把 unknown 读成"有证据"
  if (countSpecEntries(j.suites) === 0) return '套件树里没有 spec 条目'
  const counts = STATS_COUNT_KEYS.map((k) => (Number.isFinite(j.stats?.[k]) ? j.stats[k] : 0))
  return counts.some((v) => v > 0) ? '' : `${STATS_COUNT_KEYS.join('/')} 全为 0`
}

/** 证据闸的布尔面（壳的分支用它）；缺哪一样由 `describeEvidenceGap()` 说给人看。 */
export function hasCaseEvidence(json, shape) {
  return describeEvidenceGap(json, shape) === ''
}

/** 锁文件的内容就是它的身份证：释放与回收都靠这行 token 判归属。 */
const lockContent = (pid, now) => `${new Date(now).toISOString()} pid=${pid}\n`
/** 归属标记带上行尾换行，`pid=424` 就再也匹配不上 `pid=4242` 的锁。 */
const ownerTag = (pid) => `pid=${pid}\n`

/**
 * `pid` 只能由调用方（IO 壳）显式给 —— 本模块自己读 `process` 就同时违反两条立身之本：
 * ①判定核不碰环境（与 `nightlyResult` 不读产物自带的 `rep.gate.hard` 同一条规矩），
 * ②「两个会话抢同一把锁」这个形状只有在 pid 可注入时才测得出来。
 * 更实际的坏味道：默认值下漏传会写出 `pid=undefined` 的锁，`releaseLock` 的 token 从此对不上，
 * 本轮摘不掉自己的锁、只能等下一轮按陈旧回收（等于把收尾甩给运气）。所以缺就抛。
 */
function requirePid(fn, pid) {
  if (pid === undefined || pid === null || pid === '') {
    throw new TypeError(
      `${fn}: pid 必须由调用方显式传入（本轮进程号），收到 ${JSON.stringify(pid)}`
        + ' —— 判定核不读进程环境，缺它写出的锁谁都释放不掉',
    )
  }
  return pid
}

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
 *        —— `pid` 这个键**必须出现**（运行时缺就抛，见 `requirePid`）；类型面允许 `undefined`
 *        只为了让 T2 能构造「漏传」这个反例（与 `nightlyResult` 的 `hardCount` 同一套规矩）。
 * @returns {boolean} true = 锁归本轮
 */
export function acquireLock({ fs, lockPath, staleMs = STALE_LOCK_MS, now = Date.now, pid }) {
  requirePid('acquireLock', pid)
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
 * **残留窗口是三方交错，不是零窗口**（质量复审按真实 OS 语义独立复现过；纯文件系统上给不出零窗口的解，
 * 所以如实记在这里，别把下面这段读成"已闭合"）：形状要 A/B/D 三方 + 4 小时陈旧边界同时成立 ——
 * ① B 的陈旧判定**早于** A 接管（B 先 stat 到的是上一轮崩溃残留的时间，判成陈旧）；
 * ② B 真正执行 rename 时锁已是 A 的**活锁** ⇒ B 挪走的是 A 的锁；
 * ③ 在 B「挪走 → 验 mtime → 放回」这个窗口里，第三方 D 用 `wx` 正常建锁成功；
 * ④ B 验 mtime 发现是活锁、走放回，放回那次 `wx` 撞 EEXIST 被吞（这是对的：D 才是现在的持锁方），
 *    但 A 从头到尾自认为持锁 ⇒ A 与 D 同时在跑，A 裸奔。
 * 要三个取锁方在毫秒级窗口里按这个次序交错，还要都撞上 `STALE_LOCK_MS` 这个边界，而真实并发量是
 * 「几个人共享一台机器、夜跑一天一轮」—— 概率与代价都不值得为它上锁服务（租约/心跳才是零窗口的解，
 * 见上面 `STALE_LOCK_MS` 那条：本实现刻意不做租约，端口前置门才是挡住现实重叠的那一道）。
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
 *        —— `pid` 与 `acquireLock` 同规：**必须出现**（缺就抛，见 `requirePid`），模块不拿进程环境兜底。
 *        `token` 只在测试里覆盖（默认由 pid 推出本轮身份证）。
 * @returns {boolean} true = 摘掉的是本轮自己的锁
 */
export function releaseLock({ fs, lockPath, pid, token }) {
  requirePid('releaseLock', pid)
  const mine = token ?? ownerTag(pid)
  let current
  try {
    current = fs.readFileSync(lockPath, 'utf-8')
  } catch (e) {
    if (e.code === 'ENOENT') return false // 已经没锁了：无事可做，也不算成功
    throw e
  }
  if (!current.includes(mine)) return false // 不是本轮写的 ⇒ 一个字都不碰
  fs.rmSync(lockPath, { force: true })
  return true
}
