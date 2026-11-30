#!/usr/bin/env node
/**
 * e2e_nightly — 每日全量兜底轮：干净环境跑 T1+T2+T3 全套，写时间序列，报退化。
 *
 * 用法：
 *   node scripts/e2e_nightly.mjs              # 前置通过则跑，否则 SKIPPED（exit 0）
 *   node scripts/e2e_nightly.mjs --dry-run    # 只跑前置检查并打印计划
 *   node scripts/e2e_nightly.mjs --allow-dirty # 跳过「工作区必须干净」这一门
 *   node scripts/e2e_nightly.mjs --report-only <产物路径>  # 只复盘既有产物；**路径是必填项**，
 *                                                        # 缺了或写成旗标会拒判退非零，不会去跑一轮
 *
 * 硬约束（为什么这么设计见 docs/superpowers/specs/ 同名设计文档）：
 * - 杀进程 / git 写操作 / 改 docs/tasks/* 一律不做：本脚本会在无人值守时被独立
 *   会话执行，与别人的会话共享同一份工作区、同一颗 8000 端口和同一个 db.sqlite3。
 * - 前置不过一律 SKIPPED + exit 0。跳过不是失败；把跳过报成失败会让兜底轮失去可信度。
 * - 前置顺序固定为「端口/脏门 → 独占取锁 → 解释器 → unit → T1 → T3」：解释器不过关时 unit 一步都不跑，
 *   否则缺 pytest 的 .venv 会先把 unit 跑红、再把那条红随 SKIPPED 一起丢掉（1.0 复审 G2）。
 * - --dry-run 什么都不动：不取锁、不建产物目录、不写时间序列（Step 6 的自证判据）。
 * - --report-only 只读盘、同样什么都不写，但**产物形状按内容判**（`detectReportShape`）：认不出就打印
 *   「拒判」并以非零退出。悄悄退回某个默认解析器 = 把一场真有硬门槛的轮次读成「不判 DEGRADED · hard=0」
 *   （1.0 复审 J15 同族，旧写法按 `/merged.json` 文件名后缀判，产物改个名字就能关掉整条退化判据）。
 *   这条旗标还有另两条同族的口子由本批关掉：**漏写路径就当旗标不存在**（旧入口找的是"旗标后面那个参数"，
 *   缺了就整块跳过、直接落进真跑一轮）与**形状合法但零用例证据**（`suites:[]` 被打印成"没毛病"）。
 *   两者现在都与「认不出形状」走同一族拒判：报清缺了什么 + `hard=-` + 非零退出，绝不落进真跑也不判绿。
 * - 结论由 nightlyResult() 定（判据在 frontend/e2e/helpers/nightly-orchestration.mjs，被 T2 钉住）：
 *   unit/T1/T3 三个退出码 + VOID + 硬门槛全都要参与，缺一项就是假绿。
 * - 收尾**必须**打印一行 `RESULT: <verdict> · unit=… t1=… t3=… hard=…`（判绿取末尾结论行，不取 `$?`），
 *   且 unit/T1/T3 三档的全文都进同一份 run.log —— 只留 T1/T3 时，一条只因 unit 红的 FAILED 事后无从归因。
 *   三档是**各档跑完立刻追加**（不是等 T3 结束一次写）：历史失败形状就是「崩在池档中途」
 *   （lessons 2026-10-13/14），一次写等于三档随进程一起没了。
 * - 锁：`wx` 独占取，陈旧锁用 rename 原子回收（不 rm），释放前读回 token 验属主（releaseLock）。
 *   pid 由本壳读进程后显式传（判据核不碰环境）。轮次目录只随**第一次真要写档**出现：被前置门
 *   挡掉的轮次连目录都不留，留了就说明至少跑完了一档。
 * - CI=1 强制自起自收：reuseExistingServer=false 才不会复用上一轮遗留的旧包（假绿）。
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  THRESHOLDS, blockingReds, flakeTotal, gateBreaches, isVoided, WALL_HARD_MIN_SLOTS,
} from '../frontend/e2e/helpers/nightly-gates.mjs'
// 结论判据与锁的原子获取都是纯函数（同 e2e_affected.mjs ↔ affected-rules.mjs 的分工）：
// 本文件只剩 subprocess 与落盘，判据那份能被 vitest 钉住。
// releaseLock 也要走它：释放只看 lockHeld 就直接 rm，证明的是"我拿过"，不是"现在还是我的"。
// detectReportShape 同理：--report-only 拿什么形状当输入是判据，不是文件名的事（见那段注释）。
// describeEvidenceGap/hasCaseEvidence 是它的另一半：形状认得出，不代表这份产物里有用例可判。
import {
  acquireLock, nightlyResult, releaseLock, detectReportShape, describeReportShapes,
  describeEvidenceGap, hasCaseEvidence,
} from '../frontend/e2e/helpers/nightly-orchestration.mjs'
// 端口基址只有一份来源：池用它分配，夜间轮用它探测占用（两处各写一遍必然漂，
// 而漂了的后果是「探测永远说端口空闲」—— 见 portsBusy 的注释）。
import { SLOT_BACKEND_BASE, SLOT_FRONTEND_BASE } from '../frontend/e2e/helpers/pool-core.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FRONTEND = path.join(ROOT, 'frontend')
const OUT_ROOT = path.join(ROOT, 'tasks', 'e2e-nightly')
const LOCK = path.join(OUT_ROOT, 'e2e-nightly.lock')
// 并行度唯一旋钮：E2E_SLOTS（默认 4，与 pool-core 的 DEFAULT_SLOTS 同值）。
// slot 池的端口块也从 pool-core 的基址探测，避免抢别的会话。
const SLOTS = Math.max(1, Number(process.env.E2E_SLOTS || 4))

// 退化阈值住在 frontend/e2e/helpers/nightly-gates.mjs（与池的 merged.json 同处判级，
// 且被 vitest 钉住）—— 并行时代的判据不能只改这里一份。

/**
 * 基础设施塌方判定：连接级错误占比过高时，这一轮的**所有指标都不可信**，
 * 尤其不能拿它去比退化阈值。
 *
 * 为什么非有不可（2026-10-14 第六轮实证）：Playwright 自起的 `vite preview` 在第 13 次
 * attempt 就退出，于是 1099 次 attempt 里 923 次是 `ERR_CONNECTION_REFUSED`、只 23 次通过。
 * 而账本当时记的是 `FAILED · 21.2min · 3.04s/例 · flaky 0` —— 单价只计通过用例，
 * 秒失败的不进分母（这是 10-13 修对的口径），于是 23 个样本算出**比阈值还好看**的单价，
 * 一条环境塌方被记成"普通失败 + 性能正常"。无人值守的 cron 第一晚就会被这种数字骗到。
 */
const INFRA_RE =
  /ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_EMPTY_RESPONSE|ERR_NETWORK_CHANGED|ERR_ADDRESS_UNREACHABLE|ERR_TIMED_OUT|ECONNREFUSED|ECONNRESET/i
const INFRA = { minCount: 20, minShare: 0.1 }

const args = process.argv.slice(2)
const DRY = args.includes('--dry-run')
const ALLOW_DIRTY = args.includes('--allow-dirty')

/**
 * 末尾结论行 —— 这个脚本**最后打印的一行**，判绿取它，不取 `$?`
 * （docs/reference/testing-gates.md §1/§8 的 `RESULT:` 纪律；lessons 里那条
 * 「三处假绿的共同形状都是沉默的缺席」也指这个：档没跑、例没跑、结论没打，日志里都不会有一行说这件事）。
 *
 * 没跑的那一档打 `-` 而不是 0：0 会被读成「这一步过了」，而它其实一步都没走。
 * `hard` 同理：崩池轮 gateBreaches() 直接返回 []（**没判**，不是判过且零违反），复盘时报 `-`。
 * 干跑与复盘必须带着自己的标记（DRY-RUN / REPORT-ONLY）出现，绝不能冒充一次真绿。
 *
 * @param {string} verdict @param {{unit?:number|null,t1?:number|null,t3?:number|null,hard?:number|null}} [st]
 * @param {string} [note]
 */
function printConclusion(verdict, st = {}, note = '') {
  const n = (v) => (v == null ? '-' : String(v))
  console.log(
    `RESULT: ${verdict} · unit=${n(st.unit)} t1=${n(st.t1)} t3=${n(st.t3)} hard=${n(st.hard)}`
      + (note ? ` · ${note}` : ''),
  )
}

// 只复盘既有产物，不开浏览器：改阈值/改单价口径时用这条验证，
// 不该为确认一个公式再花 40 分钟跑全量。
//
// 入口只看**旗标在不在**，不看它后面有没有跟东西（2026-11-30 GATE-2 余项 ①）。旧写法
// `args.find((a, i) => args[i - 1] === '--report-only')` 找的是「旗标后面那个参数」：漏写路径时它求值成
// undefined ⇒ 整个 if 块被跳过 ⇒ 直接落进真跑那一轮（扫端口、取锁、跑池 10–25min、往时间序列写行）。
// 也就是说一条打错的自证命令就能在共享机器上起一场无人值守全量 —— 与本仓「门禁绝不多做被要求之外的事」
// 正相反。红证（scratch 树实跑，仓库产物目录不在其 ROOT 下）：tasks/w1/gate2f-red-cli-nopath-scratch.txt
// 打印的是 `SKIPPED: 端口被占用…` 并写出 latest.json/LATEST.md，exit 0 —— 它真的去走那一轮了。
// 等号式 `--report-only=path` 一起认：本仓记过同族陷阱（`--files=` 的等号式不被识别 ⇒ 真起门禁），
// 不认它就是把同一个坑留给下一次。
const REPORT_ONLY = args.find((a) => a === '--report-only' || a.startsWith('--report-only='))
if (REPORT_ONLY) {
  const rawPath = REPORT_ONLY.startsWith('--report-only=')
    ? REPORT_ONLY.slice('--report-only='.length)
    : args[args.indexOf(REPORT_ONLY) + 1]
  if (!rawPath || rawPath.startsWith('-')) {
    // 缺路径 ⇒ 拒判 + 非零，**绝不"当没这个旗标"落进真跑**。下一个参数是旗标时也拒（旧写法会把
    // `--allow-dirty` 吞成文件名，报一句"文件不存在"，理由与事实不符）。
    console.log('用法：node scripts/e2e_nightly.mjs --report-only <产物路径>'
      + '（池的 merged.json 或 Playwright 的 results.json）')
    console.log(`拒判：--report-only ${rawPath ? `后面跟的是另一个旗标「${rawPath}」，不是产物路径` : '没给产物路径'}`
      + ' —— 缺路径就当复盘没被要求，会把一条打错的命令变成一场真跑（本轮就是来关它的）')
    printConclusion('REPORT-ONLY', {}, '缺产物路径 ⇒ 一条判据都没跑（不是零违反），'
      + '未取锁、未建产物目录、未起轮次，四档退出码未采 ⇒ 不判绿')
    process.exit(1)
  }
  const reportPath = path.resolve(rawPath)
  const relPath = path.relative(ROOT, reportPath) || reportPath
  // 产物形状按**解析出来的内容**判，不按文件名后缀（1.0 复审 J15 同族）：旧写法
  // `reportPath.endsWith('/merged.json') ? parseMerged : parseReport` 让「给产物换个名字」这一只手就能
  // 关掉整条退化判据 —— 池的 merged 内容被当 Playwright results.json 解析 ⇒ `suites` 不存在 → specs=0、
  // verdict 被丢掉 → 打印「不判 DEGRADED · hard=0」，一场真有两条硬门槛的轮次读成"没毛病"
  // （复审建 VOID 现场时实测到，见 tasks/w1/gate2e-red.log）。判据是纯函数 detectReportShape()，
  // 住在 nightly-orchestration.mjs、被 e2eNightlyOrchestration.spec.ts 钉住；本壳只管读盘与分派。
  let parsed = null
  let readIssue = null
  try {
    parsed = JSON.parse(fs.readFileSync(reportPath, 'utf-8'))
  } catch (e) {
    readIssue = e.code === 'ENOENT' ? '文件不存在' : `JSON 解析失败（${e.message}）`
  }
  const shape = readIssue ? 'unknown' : detectReportShape(parsed)
  if (shape === 'unknown') {
    // 认不出就**拒判**并退非零：这里最坏的修法不是"报错"，是悄悄退回某个解析器 ——
    // 那等于把「这一维没判」打印成「判过、零违反」，正是本档要关掉的假绿。
    console.log(`拒判：认不出 ${relPath} 的产物形状${readIssue ? `（${readIssue}）` : '（两侧判别字段都不齐）'}`
      + ` —— 只认 ${describeReportShapes()}`)
    printConclusion('REPORT-ONLY', {}, '形状认不出 ⇒ 一条判据都没跑（不是零违反），四档退出码未采 ⇒ 不判绿')
    process.exit(1)
  }
  // 形状认得出 ≠ 这份产物带证据（2026-11-30 GATE-2 余项 ②）：`suites: []` + 一个 stats 对象会**正确地**
  // 判成 results，然后旧通路打印「specs=0 · 不判 DEGRADED · hard=0」并退 0（红证 tasks/w1/gate2f-red-cli-empty-*.txt）。
  // 判据是纯函数 hasCaseEvidence()/describeEvidenceGap()，与池侧 `specs === 0 ⇒ INFRA`（pool-core.classifySlotHealth）
  // 和 `planGuard` 的 0 计划拒起同一条口径，只是这条通路此前没有那道地板。措辞刻意与 unknown 那条分开：
  // unknown 的动作是「你拿错文件了」，零证据的动作是「这一轮池崩了 / 选择器一条没匹配到 ⇒ 重跑才是结论」。
  if (!hasCaseEvidence(parsed, shape)) {
    console.log(`拒判：${relPath} 形状=${shape} 但零用例证据（${describeEvidenceGap(parsed, shape)}）`
      + ` —— 只认 ${describeReportShapes()}`)
    printConclusion('REPORT-ONLY', {}, `形状=${shape} 但零用例证据 ⇒ 一条判据都没跑，不是零违反`
      + '（崩池轮或选择器没匹配到用例 ⇒ 重跑才是结论），四档退出码未采 ⇒ 不判绿')
    process.exit(1)
  }
  const rep = shape === 'merged' ? parseMerged(reportPath) : parseReport(reportPath)
  const b = breach(rep, rep.slotsPlanned ?? rep.slots ?? 1)
  console.log(
    `形状=${shape}（按内容判，非文件名）· specs=${rep.specs} 墙钟=${(rep.wallMs / 60000).toFixed(1)}min ` +
      `单价=${(rep.perSpecMs / 1000).toFixed(2)}s/例 ` +
      `flaky=${rep.stats?.flaky} unexpected=${rep.stats?.unexpected} skipped=${rep.stats?.skipped} ` +
      `拒连=${rep.infraCount}/${rep.attempts}` +
      (rep.slots ? ` · ${rep.slots}slot 效率=${(rep.efficiency ?? 0).toFixed(2)}` : '') +
      (rep.recheck ? ` · 复跑：真红${rep.recheck.confirmed.length} 抖动${rep.recheck.loadFlakes.length} 未决${rep.recheck.unresolved.length}` : ''),
  )
  // VOID 判定必须走 isVoided：池的 merged.json 写的是 `verdict='VOID (infra)'`，只有旧串行产物写
  // `voidInfra`。原先只看 rep.voidInfra ⇒ 拿 merged.json 复盘一场崩池会打印「不判 DEGRADED」，
  // 而 gateBreaches 对 VOID 轮直接返回空列表 —— 复盘通路自己造了一次假绿（1.0 复审 J15）。
  if (isVoided(rep)) console.log(`判 VOID(infra)：连接级错误占 ${(rep.infraShare * 100).toFixed(1)}%，本轮指标不可信`)
  else console.log(b.length ? `判 DEGRADED：${b.map((x) => x.message).join('；')}` : '不判 DEGRADED')
  for (const [f, ms] of rep.top.slice(0, 5)) console.log(`  ${(ms / 1000).toFixed(0).padStart(5)}s  ${f}`)
  // 复盘只复盘产物：四档退出码这一步压根没采，所以结论行报的是「产物的硬门槛」，并写明不判绿。
  // 崩池轮的 hard 报 null（→ `-`）而不是 0：gateBreaches 对 VOID 直接返回 []，那是「这一维没判」，
  // 打成 0 会被下一双读日志的眼睛当成「复盘过、零硬门槛」。
  printConclusion('REPORT-ONLY', { hard: isVoided(rep) ? null : b.filter((x) => x.hard).length },
    isVoided(rep)
      ? `只复盘 ${shape} 形状的产物，四档退出码未采、崩池轮不判硬门槛 ⇒ hard=- 且都不判绿`
      : `只复盘 ${shape} 形状的产物，四档退出码未采 ⇒ 不判绿`)
  process.exit(0)
}

function git(...a) {
  return execFileSync('git', a, { cwd: ROOT, encoding: 'utf-8' }).trim()
}

function portsBusy() {
  // 要探的是「本轮实际会用到的端口」，不是写死的 8000/3000：
  // playwright.config.ts 与 vite.config.ts 现在同读 E2E_PORT / E2E_FRONTEND_PORT，
  // 端口值的来源只能有一份，否则设了变量的那轮会探错端口（未设时与旧行为逐字一致）。
  // T3 走 slot 池 ⇒ 探的是 SLOT_BACKEND_BASE/SLOT_FRONTEND_BASE 起各 60 个口（与池的 prefetchPorts 同跨度，
  // 两边口径必须一致，否则一边认为空闲、另一边认为占用）。仍带 8000/3000：手工设过 PW_NO_WEBSERVER 的会话在那上面服务。
  const wanted = new Set(['8000', '3000'])
  for (let i = 0; i < 60; i++) {
    wanted.add(String(SLOT_BACKEND_BASE + i))
    wanted.add(String(SLOT_FRONTEND_BASE + i))
  }
  try {
    const out = execFileSync('netstat', ['-ano'], { encoding: 'utf-8' })
    const busy = []
    for (const line of out.split('\n')) {
      // \d{4} 会**漏掉五位端口**：slot 基址挪到 21001/22001 后这条门会永远报「空闲」，
      // 于是夜间轮去抢一个别的池正在用的端口块 —— 位数上限按 5 写（TCP 端口最多 65535）。
      const m = /^\s*TCP\s+\S+:(\d{1,5})\s+\S+\s+(LISTENING)/i.exec(line)
      if (m && wanted.has(m[1])) busy.push(`${m[1]}(${m[2].toLowerCase()})`)
    }
    return [...new Set(busy)]
  } catch (e) {
    return [`netstat 读取失败: ${e.message}`] // 读不到就当占用，宁跳过不误跑
  }
}

/**
 * 前置门只做**端口 / 脏门**两件事。
 *
 * 锁不在这里判：原先这里 `existsSync(LOCK)` → 主流程再 `writeFileSync(LOCK)`，两步之间第二个会话
 * 也能判定「没锁」，于是两轮全量同时开跑（1.0 复审 J13）。锁改由 acquireLock() 用 `wx` 独占创建，
 * 陈旧判定（>4h 才回收）也住在同一个函数里 —— 判据只有一份。
 * 解释器（pytest）探针也不在这里：它要在取锁之后、跑 unit 之前判，好把 SKIPPED 与 unit 红分开。
 */
function precheck() {
  const busy = portsBusy()
  if (busy.length) return `端口被占用 ${busy.join(', ')} —— 另一会话在服务，跳过而不是抢它的端口`
  if (!ALLOW_DIRTY) {
    // 只查**被跟踪文件的未提交改动**：这条门防的是"别人的在制品被算到本轮账上"
    // （2026-10-14 实测两次：另一会话在夜跑后端套件跑到一半时改
    // test/backend/test_browse_api.py，制造出一条自相矛盾的假失败，而该文件单独重跑 31 例全过）。
    // 未跟踪目录（如工具自己的 .qoder-credits/）改不动测试结果，
    // 却会迫使运维加 --allow-dirty 绕过整条门 —— 那是净损失，所以按 untracked=no 判。
    const dirty = git('status', '--porcelain', '--untracked-files=no').split('\n').filter(Boolean)
    if (dirty.length) return `工作区有 ${dirty.length} 项未提交改动 —— 全量结果会算到本不归属它的会话头上`
  }
  return null
}

function backendLabels() {
  const apps = fs
    .readdirSync(path.join(ROOT, 'apps'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('__'))
    .map((e) => `apps.${e.name}`)
  return ['test.backend', ...apps]
}

function run(cmd, env = {}, cwd = FRONTEND) {
  console.log(`$ ${cmd}`)
  if (DRY) return { status: 0, output: '' }
  const r = spawnSync(cmd, { cwd, encoding: 'utf-8', shell: true, env: { ...process.env, ...env } })
  return { status: r.status ?? 1, output: `${r.stdout ?? ''}\n${r.stderr ?? ''}` }
}

/** Playwright JSON reporter → { 墙钟, 计数, 按 spec 文件累计耗时 top, 基础设施塌方判定 }。 */
function parseReport(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf-8'))
  const perFile = new Map()
  let specs = 0
  let passMs = 0
  let passCount = 0
  let attempts = 0
  let infraCount = 0
  const walk = (node) => {
    for (const s of node.specs ?? []) {
      specs += 1
      const results = (s.tests ?? []).flatMap((t) => t.results ?? [])
      const ms = results.reduce((a, r) => a + (r.duration ?? 0), 0)
      // 单价只按**跑完并通过**的用例计：连不上、秒失败的那些时长≈0，
      // 把它们算进分母会让"整片崩溃"看起来比健康轮更快（2026-10-13 首跑实测 4.48 < 6.29）。
      // 但这条修法有个反面：通过样本极少时单价依然可能好看 → 必须配下面的 INFRA 判定。
      for (const r of results) {
        attempts += 1
        if (r.status === 'passed') { passMs += r.duration ?? 0; passCount += 1 }
        const msg = r.error?.message ?? ''
        if (INFRA_RE.test(msg)) infraCount += 1
      }
      const key = s.file ?? '(unknown)'
      perFile.set(key, (perFile.get(key) ?? 0) + ms)
    }
    for (const c of node.suites ?? []) walk(c)
  }
  for (const s of j.suites ?? []) walk(s)
  const top = [...perFile.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
  const infraShare = attempts ? infraCount / attempts : 0
  // 实测：墙钟在 stats.duration，顶层 duration 是 undefined。
  return {
    stats: j.stats ?? {}, specs, wallMs: j.stats?.duration ?? j.duration ?? 0,
    // 2026-10-13 首跑：255 例通过 / 26.7 min → 6.29 s/例（workers=1）。分母为 0 时不判退化。
    perSpecMs: passCount ? passMs / passCount : 0,
    attempts, passCount, infraCount, infraShare,
    // 既要有绝对量下限（别因一两条偶发拒连就作废），也要占比门槛
    voidInfra: infraCount >= INFRA.minCount && infraShare >= INFRA.minShare,
    top,
  }
}

/** slot 池的 merged.json → 判据需要的形状（自带 verdict/efficiency/recheck/per-file top） */
function parseMerged(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf-8'))
  const top = Object.entries(j.files ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 10)
  // 池只按 slot 记 refusedCount（判 INFRA 用的是逐 slot ≥5），占比在这里折算 ——
  // VOID 那行要说「连接级错误占百分之几」，缺这个字段就会打印成 NaN%。
  const infraCount = (j.health ?? []).reduce((a, h) => a + (h.refusedCount ?? 0), 0)
  return {
    ...j, top, passCount: j.passCount ?? 0,
    infraCount,
    attempts: j.specs ?? 0,
    infraShare: j.specs ? infraCount / j.specs : 0,
  }
}

function breach(rep, slots = 1) {
  return gateBreaches(rep, slots)
}

const now = new Date()
const today = [
  now.getFullYear(),
  String(now.getMonth() + 1).padStart(2, '0'),
  String(now.getDate()).padStart(2, '0'),
].join('-')
// 目录带**本地时分**：产物目录原先只按日期命名，同一天跑第二轮会静默覆盖第一轮的
// results.json + run.log（2026-10-14 实测：第五轮「365 通过 / 1 红」的有效产物被第六轮
// 那场 923 次拒连的塌方整个盖掉，账本里那一行也一起没了）。
const stamp = `${today}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`
const outDir = path.join(OUT_ROOT, stamp)
const jsonFile = path.join(outDir, 'results.json')      // 旧产物名，仅供 --report-only 读历史
const mergedFile = path.join(outDir, 'merged.json')     // slot 池的合并统计

// 锁文件本身住在 tasks/e2e-nightly/ 里，所以**放锁的父目录**必须在取锁前存在（真跑才建 —— --dry-run
// 什么都不动），否则 `writeFileSync(LOCK, 'wx')` 会以 ENOENT 崩在前置门之前（scratch 树实测到的形状）。
if (!DRY) fs.mkdirSync(OUT_ROOT, { recursive: true })
// 这里建的只是放锁的父目录：**轮次目录** outDir 更晚 —— 交给 logStage() 在**第一次真要写档**时建。
// 为什么不在这里建（GATE-2 三轮小项）：旧壳先 `mkdirSync(outDir)` 再走端口/脏门/锁，于是每轮被前置门
// 挡掉的 SKIPPED 都在 tasks/e2e-nightly/ 下留一个空目录；连「取锁后再建」也还会为「解释器门没过」那轮
// 留空目录（scratch 树实跑实测到）。目录只在有内容可写时出现 ⇒ 读的人看到目录就知道真跑过一档。
// DRY 只打印计划、什么都不跑，前置门（防的是「真跑时抢别人的端口/工作区」）无意义。
let skip = DRY ? null : precheck()
let lockHeld = false
if (!skip && !DRY) {
  // 独占取锁（flag:'wx'）：拿不到就是别的会话在跑，判跳过而不是抢它的现场。
  // pid 由壳读进程再显式传：判定核不碰环境（缺参模块会抛，见 nightly-orchestration.mjs 的 requirePid）。
  lockHeld = acquireLock({ fs, lockPath: LOCK, pid: process.pid })
  if (!lockHeld) skip = `锁 ${path.relative(ROOT, LOCK)} 已被占用 —— 已有轮次在跑（超 4h 的陈旧锁才会被回收）`
}
const runLogFile = path.join(outDir, 'run.log')
let runLogStarted = false
/**
 * 一档跑完**立刻**把全文追加进同一份 run.log（段头：unit → T3 顺序固定，段体不截断）。
 *
 * 为什么不攒到 T3 之后一次写（GATE-2 三轮主项）：这条通路要治的是「一轮红只在某个档、事后得能归因」，
 * 而历史失败形状恰恰是**崩在池档中途**（lessons 2026-10-13/14：挂死、vite preview 中途退出后整片拒连）。
 * 一次写等于把已跑完的 unit/T1 全文押在「进程能活到最后」上 —— 崩了就连同归因一起没了，第 ④ 条白修。
 * 顺带：无人值守时 `tail` 抓到的也是最新一档，不用等整轮结束才知道跑到哪儿。
 */
function logStage(title, status, output) {
  if (DRY) return
  if (!runLogStarted) {
    fs.mkdirSync(outDir, { recursive: true }) // 轮次目录按需建（被门禁挡掉的轮次根本走不到这一步）
    fs.writeFileSync(runLogFile, `===== 夜跑轮次 ${stamp}（三档全文按 unit → T1 → T3 顺序追加）=====\n`)
    runLogStarted = true
    console.log(`日志: ${path.relative(ROOT, runLogFile)}`)
  }
  fs.appendFileSync(runLogFile, `===== ${title}（exit=${status}）=====\n${output}\n`)
}
const series = []
// 四档退出码 + 硬门槛条数，只为末尾那行 RESULT: 存在（缺档留 null ⇒ 打印成 `-`）。
const stages = { unit: null, t1: null, t3: null, hard: null }

if (skip) {
  console.log(`SKIPPED: ${skip}`)
  series.push({ date: today, stamp, result: 'SKIPPED', reason: skip })
} else {
  try {
    // 解释器门排在 unit **之前**：缺 pytest 的 .venv 会把 import 失败伪装成回归，所以拒跑；
    // 而旧顺序先跑 unit 再探解释器，探测一失败就把已经跑出来的 unit 红整条丢掉、记成 SKIPPED（1.0 复审 G2）。
    const py = run('python -c "import pytest"', {}, ROOT)
    if (py.status !== 0) {
      console.log('SKIPPED: `python` 无 pytest —— .venv 会缺它并把 import 失败伪装成回归，拒绝在夜间轮里用错解释器')
      series.push({ date: today, stamp, result: 'SKIPPED', reason: 'python 无 pytest' })
    } else {
      const unit = run('npm run test:unit')
      stages.unit = unit.status
      logStage('npm run test:unit', unit.status, unit.output)
      const labels = backendLabels()
      const t1 = run(`python manage.py test ${labels.join(' ')}`, { PYTHONIOENCODING: 'utf-8' }, ROOT)
      stages.t1 = t1.status
      logStage('python manage.py test', t1.status, t1.output)
      // T3 走 slot 池：1 进程 = 1 worker = 1 slot，每 slot 独立库副本 + 独立 data_dir + 独立端口对。
      // CI / 端口 / slot 目录等全部由池注入，不在这里拼。
      const t3 = run(`node scripts/e2e_pool.mjs --slots=${SLOTS}`, { LQDP_E2E_OUTDIR: outDir }, ROOT)
      stages.t3 = t3.status
      logStage('npx playwright test', t3.status, t3.output)
      // 无头作业必须自己留下可归因的现场：webServer 的 stdout/stderr 只在进程内，
      // 不落盘就永远不知道「30 分钟处大面积连不上」是谁把服务杀了（2026-10-13 首跑的教训）。
      // **unit 也要落盘**（GATE-2 复审缺陷 ④）：旧壳只写 T1/T3 两段，于是"只因 unit 红"的轮次
      // 留下一句 FAILED 和一份没有 unit 的日志，事后完全无法归因。三段都写全文，不截断，
      // 且各档跑完就追加（见 logStage）—— 崩在池档中途时前两档已经在盘上。
      if (DRY) {
        series.push({ date: today, result: 'DRY-RUN', breaches: [] })
      } else if (!fs.existsSync(mergedFile)) {
        console.log(`FAILED: slot 池未产出 ${path.relative(ROOT, mergedFile)}（exit=${t3.status}）—— 各 slot 的 run.log 是归因入口`)
        series.push({ date: today, stamp, result: 'FAILED', reason: '无 merged.json 产物', breaches: [] })
      } else {
        const rep = parseMerged(mergedFile)
        const slotsUsed = rep.slotsPlanned ?? rep.slots ?? SLOTS
        const breaches = breach(rep, slotsUsed)
        const hard = breaches.filter((b) => b.hard)
        stages.hard = hard.length
        const red = blockingReds(rep)
        console.log(
          `T3: ${rep.specs} 例 / ${(rep.wallMs / 60000).toFixed(1)}min / ${slotsUsed} slot | 单价 ${(rep.perSpecMs / 1000).toFixed(2)}s/例 · 效率 ${(rep.efficiency ?? 0).toFixed(2)} | unexpected=${rep.stats?.unexpected} flaky=${rep.stats?.flaky} skipped=${rep.stats?.skipped}` +
          (rep.recheck ? ` | 复跑判级：真红 ${rep.recheck.confirmed.length} · 负载抖动 ${rep.recheck.loadFlakes.length} · 悬而未决 ${rep.recheck.unresolved.length}` : '') +
          (red.count ? ` | 拦门禁的真红 ${red.count}` : ''),
        )
        for (const [f, ms] of rep.top) console.log(`  ${(ms / 1000).toFixed(1).padStart(7)}s  ${f}`)
        const voided = isVoided(rep)
        if (voided) {
          // 环境塌方（池自判：某 slot 成片红带连接级错误）—— 指标全部不可信，重跑才是结论
          console.log(
            `VOID (infra): slot${(rep.infraSlots ?? []).join('/slot')} 崩池 ` +
              `（通过 ${rep.passCount}/${rep.specs} 例）—— 本轮不计退化、不比单价，**请重跑**；` +
              `现场保留在 ${path.relative(ROOT, outDir)}`,
          )
        } else if (breaches.length) {
          console.log(`⚠ DEGRADED: ${breaches.map((b) => b.message).join('; ')}`)
        }
        series.push({
          date: today,
          stamp,
          // 结论由纯函数定：unit/T1/T3 三个退出码 + VOID + 硬门槛缺一不判绿（判据与用例
          // 都在 nightly-orchestration.mjs / e2eNightlyOrchestration.spec.ts）。旧表达式漏了 t3.status，
          // 而单列的 blockingReds 与 gateBreaches 的 red 硬条目重复（red.count>0 必然进 hard）。
          result: nightlyResult({
            pytestStatus: py.status, unitStatus: unit.status, t1Status: t1.status, t3Status: t3.status,
            rep, hardCount: hard.length,
          }),
          breaches: voided ? [] : breaches.map((b) => b.message),
          hardBreaches: voided ? [] : hard.map((b) => b.message),
          slots: slotsUsed,
          efficiency: rep.efficiency ?? null,
          flakeTotal: flakeTotal(rep),
          recheck: rep.recheck
            ? { confirmed: rep.recheck.confirmed, loadFlakes: rep.recheck.loadFlakes, unresolved: rep.recheck.unresolved }
            : null,
          specs: rep.specs,
          wallMs: rep.wallMs,
          // 崩池轮的单价不进时间序列：它只由跑通的那几十例算出，比健康轮还好看，
          // 留下这一行下次就能被当成「性能正常」的基线（1.0 复审 J15；旧写法判的是 rep.voidInfra，
          // 而池写的是 verdict ⇒ 真崩池时这条 null 从来不生效）。
          perSpecMs: voided ? null : rep.perSpecMs,
          infraCount: rep.infraCount,
          attempts: rep.attempts,
          stats: rep.stats,
          top: rep.top,
        })
      }
    }
  } finally {
    // 只摘**此刻仍属于本轮**的那把锁（GATE-2 复审缺陷 ①的另一半）：`lockHeld` 只证明"我拿到过"，
    // 不证明"现在还是我的"——超过 4h 的轮次会被下一轮按陈旧锁回收，那时 rmSync 摘的是别人的现场。
    // DRY 与被别人占用的轮次连 lockHeld 都是 false，一步都不碰。
    if (lockHeld) releaseLock({ fs, lockPath: LOCK, pid: process.pid })
  }
}

// DRY 只出计划，不写时间序列（否则假轮次会污染退化判断的曲线）。
if (DRY) {
  console.log('(dry-run：未执行、未取锁、未建产物目录，latest.json/LATEST.md 未动)')
  printConclusion('DRY-RUN', {}, '未执行任何一档 ⇒ 不判绿')
  process.exit(0)
}

// 时间序列：latest.json 保留最近 30 轮，供「越来越慢」这类判断有曲线可看。
const latestFile = path.join(OUT_ROOT, 'latest.json')
let history = []
try {
  history = JSON.parse(fs.readFileSync(latestFile, 'utf-8'))
} catch {}
// 同一天**只合并「跳过」轮次**（它们没跑、留一条就够）。有效轮次一律保留：
// 原先这里是「同一天只留最后一轮」，于是第二次跑会把第一次的账目行静默顶掉
// （2026-10-14 实测：第五轮 365 通过/1 红 那行被第六轮那场塌方盖掉）。
const cur = series[0]
history = [...(Array.isArray(history) ? history : []).filter(
    (h) => h.date !== cur?.date || h.result !== 'SKIPPED',
  ),
  ...series,
].slice(-30)
fs.writeFileSync(latestFile, JSON.stringify(history, null, 2))

const rows = history
  .slice()
  .reverse()
  .map((h) => {
    const when = h.stamp || h.date
    if (h.result === 'SKIPPED') return `| ${when} | SKIPPED | ${h.reason} | — |`
    if (h.result === 'VOID-INFRA')
      return `| ${when} | ❌ VOID (infra) | ${h.infraCount}/${h.attempts} 次 attempt 连接级失败，指标不可信 | 请重跑 |`
    // 硬门槛红优先于趋势告警：`breaches` 里含 soft 条目，单看它分不清「拦了」还是「只是记账」
    const warn = h.hardBreaches?.length ? '⛔ HARD ' : h.breaches?.length ? '⚠ DEGRADED ' : ''
    if (h.wallMs == null) return `| ${when} | ${warn}${h.result} | ${h.reason ?? '—'} | — |`
    const price = h.perSpecMs == null ? '—' : ` · ${(h.perSpecMs / 1000).toFixed(2)}s/例`
    const par = h.slots ? ` · ${h.slots}slot 效率${(h.efficiency ?? 0).toFixed(2)}` : ''
    const fl = h.flakeTotal == null ? (h.stats?.flaky ?? '?') : h.flakeTotal
    const rc = h.recheck && (h.recheck.loadFlakes.length + h.recheck.unresolved.length)
      ? ` / 抖动${h.recheck.loadFlakes.length} 未决${h.recheck.unresolved.length}` : ''
    return `| ${when} | ${warn}${h.result} | ${(h.wallMs / 60000).toFixed(1)}min${price}${par} | ${h.specs} 例 / flaky ${fl}${rc} |`
  })
  .join('\n')

fs.writeFileSync(
  path.join(OUT_ROOT, 'LATEST.md'),
  `# 夜间全量兜底轮（最近 ${history.length} 轮）

阈值：墙钟 ${THRESHOLDS.wallMs / 60000}min（目标兼挂死；仅 ≥${WALL_HARD_MIN_SLOTS} slot 硬判）· 单价 ${THRESHOLDS.perSpecMs / 1000}s/例（告警）· 用例 ${THRESHOLDS.specs} · flaky ${THRESHOLDS.flakes} · 效率 ≥${THRESHOLDS.efficiencyFloorFactor}×slot（告警）
判级：硬门槛 = 墙钟（≥4 slot）/ 用例数 / flaky / 真红；单价与效率只记趋势。真红与"复跑没验成"拦，硬门槛不受复跑放行影响。崩池轮 verdict=VOID 不计退化。
最近一轮明细：\`tasks/e2e-nightly/${stamp}/\`（merged.json + slot<i>.run.log + slot<i>.results.json + 合并 HTML）

| 日期 | 结果 | 墙钟 | 规模 |
|---|---|---|---|
${rows}

> 出现 ⚠ DEGRADED 时：按 docs/superpowers/specs/ 的三层判据，把最慢文件的断言下沉到 T1/T2，
> 或删掉已陈旧的 T0。别靠加大超时来「消红」。
`,
)

const s = series[0]
// 最后一行必须是结论行：无人值守的夜里没人翻整份 run.log，`tail -20` 抓到什么就算什么
//（docs/reference/testing-gates.md §1/§8「判绿取末尾结论行」；lessons 的「沉默的缺席」就是缺这一行）。
printConclusion(s?.result ?? 'FAILED', stages)
// VOID-INFRA 也要非零退出：环境塌方是"这轮没结论、需要有人重跑"，不是"没事"。
process.exit(s?.result === 'FAILED' || s?.result === 'VOID-INFRA' ? 1 : 0)
