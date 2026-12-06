// frontend/e2e/helpers/pool-core.mjs
// slot 池的纯逻辑：无 fs、无子进程、无 Playwright —— 全部可在 vitest(node) 下断言。
// 消费方有两个：scripts/e2e_pool.mjs（编排）与 frontend/e2e/helpers/slot.ts（harness 读清单）。
// 判据见 docs/superpowers/specs/2026-10-14-e2e-slot-pool-parallel-design.md
import path from 'node:path'
import { gateBreaches, isVoided } from './nightly-gates.mjs'

/**
 * slot 端口块。选 21001/22001 是**端口卫生**，不是「修好了掉线」——
 * 本机 `netsh int ipv4 show dynamicport tcp` = 起始 1024 / 数量 13977（临时端口区间覆盖 1024–15000），
 * 旧基址 8101/3101 整个泡在里面，监听端口落在临时端口区间里本身就是错的。
 *
 * **但「这就是掉线原因」已被实验否掉**（2026-10-15）：换到区间外之后，轮 `073154-42100`
 * 仍在 60s / 160s 各掉一个 preview（22002、22003），形状与旧基址一模一样。
 * 真因仍未定；看门狗的 `captureDeathSnapshot` 是唯一在攒证据的位置，别把这里当结论读。
 */
export const SLOT_BACKEND_BASE = 21001
export const SLOT_FRONTEND_BASE = 22001
export const DEFAULT_SLOTS = 4
export const MAX_SLOTS = 6
export const SLOT_TARGET_MS = 240_000

/** 由 LPT 总量反推 slot 数：目标是单 slot 墙钟不超过 SLOT_TARGET_MS */
export function autoSlots(totalMs, cap = DEFAULT_SLOTS) {
  return Math.max(1, Math.min(cap, Math.ceil((totalMs || 0) / SLOT_TARGET_MS)))
}

/**
 * CLI 解析：`--k=v`、`--k v`、布尔 `--k` 三种写法都认。
 * 只认空格形式的后果实测过：`--slots=1` 被当成没给 ⇒ 静默按默认档跑（等于偷偷改了并行度）。
 * 未在 defaults 里声明的 `--x` 一律进 `unknown`，供调用方拒绝而不是忽略。
 */
export function parseArgs(argv, defaults = {}) {
  const out = { files: [], unknown: [] }
  const set = (name, value) => {
    out[name] = value
    const camel = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    if (camel !== name) out[camel] = value
  }
  for (const [k, v] of Object.entries(defaults)) set(k, v)
  const dd = argv.indexOf('--')
  const head = dd < 0 ? argv : argv.slice(0, dd)
  out.files = dd < 0 ? [] : argv.slice(dd + 1)
  for (let i = 0; i < head.length; i++) {
    const tok = head[i]
    if (!tok.startsWith('--')) { out.unknown.push(tok); continue }
    const eq = tok.indexOf('=')
    const name = eq < 0 ? tok.slice(2) : tok.slice(2, eq)
    if (!(name in defaults)) out.unknown.push(tok)
    if (eq >= 0) { set(name, tok.slice(eq + 1)); continue }
    const next = head[i + 1]
    if (typeof defaults[name] !== 'boolean' && next !== undefined && !next.startsWith('--')) { set(name, next); i++ }
    else set(name, true)
  }
  return out
}

/** 连续 n 对端口；扫不到就抛 —— 宁可拒绝启动，也不复用别人在跑的服务 */
export function allocatePortBlock(n, isTaken, baseBackend = SLOT_BACKEND_BASE, baseFrontend = SLOT_FRONTEND_BASE) {
  for (let shift = 0; shift < 40; shift++) {
    const startBackend = baseBackend + shift * n
    const startFrontend = baseFrontend + shift * n
    const block = Array.from({ length: n }, (_, i) => ({ backend: startBackend + i, frontend: startFrontend + i }))
    if (block.every((p) => !isTaken(p.backend) && !isTaken(p.frontend))) return block
  }
  throw new Error(`端口块不足：需要 ${n} 对连续端口（基址 ${baseBackend}/${baseFrontend}，已试 40 个块）`)
}

/**
 * LPT：按实测时长降序，逐个投进当前最轻的桶。
 * 用实测时长而非文件数 —— 386 例里 top5 文件占 31%、中位只有 7.8s，等文件数切分必然一个桶拖尾。
 * 同权重以文件名字序定，使跨运行的桶组合尽量稳定（污染才可复现）。
 * 无权重文件（夜间 JSON 缺失或陈旧）第二遍按桶内文件数轮转，平票看 ms：
 * 否则 0 权重会让它们全堆进毫秒数最低的桶；全 0 时还会把所有文件折进 0 号桶（空桶被过滤后变 1 slot）。
 */
export function partitionFiles(files, durationsMs, n) {
  if (n < 1) throw new Error('slot 数 n 必须 ≥ 1')
  const buckets = Array.from({ length: n }, () => ({ ms: 0, files: [] }))
  const order = [...files].sort((a, b) => (durationsMs[b] ?? 0) - (durationsMs[a] ?? 0) || a.localeCompare(b))
  const weighted = order.filter((f) => (durationsMs[f] ?? 0) > 0)
  const unweighted = order.filter((f) => !((durationsMs[f] ?? 0) > 0))
  for (const file of weighted) {
    let lightest = buckets[0]
    for (const bucket of buckets) {
      if (bucket.ms < lightest.ms || (bucket.ms === lightest.ms && bucket.files.length < lightest.files.length)) {
        lightest = bucket
      }
    }
    lightest.files.push(file)
    lightest.ms += durationsMs[file] ?? 0
  }
  for (const file of unweighted) {
    let lightest = buckets[0]
    for (const bucket of buckets) {
      if (bucket.files.length < lightest.files.length
        || (bucket.files.length === lightest.files.length && bucket.ms < lightest.ms)) {
        lightest = bucket
      }
    }
    lightest.files.push(file)
  }
  return buckets.map((b) => b.files.sort((a, c) => a.localeCompare(c)))
}

// 编排器在 Windows 下用 shell:true 起 Playwright，这些串会直接进命令行 ⇒ 自己把关
const UNSAFE = /["'\s&|^<>()!*$[\];,{}\\]/
export function assertSafeRelPath(p) {
  if (UNSAFE.test(p)) throw new Error(`路径不安全（含 shell 元字符/空格）: ${p}`)
  return p
}

export function buildSlotManifest({ index, ports, slotRoot, templateRoot, redisDb, secretKey, blobRoot, evidenceRoot }) {
  // 取证文件（run.log / results.json）刻意**不放在 slotRoot 里**：收尾会 rmSync(slotRoot) 回收 1GB 级镜像，
  // 一起删掉就等于在最需要看日志的那一轮把证据销毁了（实测归因 A/C 两组红时没日志可看）。
  const ev = evidenceRoot ?? slotRoot
  return {
    index,
    backendPort: ports.backend,
    frontendPort: ports.frontend,
    dataDir: slotRoot,
    tempDir: path.join(slotRoot, 'temp'),
    dbPath: path.join(slotRoot, 'db.sqlite3'),
    mediaDir: path.join(slotRoot, 'media'),
    systemConfigFile: path.join(slotRoot, 'system-config.json'),
    slotFile: path.join(slotRoot, 'slot.json'),
    authDir: path.join(slotRoot, '.auth'),
    downloadsDir: path.join(slotRoot, '.downloads'),
    // merge-reports 只接受**一个**目录 ⇒ 编排器给所有 slot 传同一个 blobRoot（blob 文件名自带随机后缀，不冲突）
    blobDir: blobRoot ?? path.join(slotRoot, 'blob'),
    jsonOut: path.join(ev, `slot${index}.results.json`),
    logFile: path.join(ev, `slot${index}.run.log`),
    templateDbPath: path.join(templateRoot, 'db.sqlite3'),
    templateMediaDir: path.join(templateRoot, 'media'),
    redisDb,
    secretKey,
  }
}

/**
 * 每 slot 的进程环境。
 * - CI=1：forbidOnly 生效、retries=2，且 playwright.config 的 reuseExistingServer 关掉
 * - DJANGO_SETTINGS_MODULE=e2e_slot + LQDP_E2E_SLOT_DIR：库/媒体/临时区的唯一来源。
 *   刻意不注入存储目录重定向相关变量 —— 那条通路是 move 语义（spec §4.1、lessons 2026-10-14）
 * - SECRET_KEY 逐 slot 不同：每份库副本里 admin 的 PK 都是 1，共用密钥时端口一搞错就是静默写别人的库
 * - SFTP 会话缓存键是 sftp:conn:<user_id>（apps/sftp/cache.py:43,116），同理必须逐 slot 换 Redis db
 */
export function slotEnv(manifest, baseEnv = process.env) {
  return {
    ...baseEnv,
    LQDP_E2E_SLOT_FILE: manifest.slotFile,
    LQDP_SYSTEM_CONFIG_FILE: manifest.systemConfigFile,
    DJANGO_SETTINGS_MODULE: 'config.settings.e2e_slot',
    LQDP_E2E_SLOT_DIR: manifest.dataDir,
    LQDP_ACCESS_TOKEN_MINUTES: '720',
    SECRET_KEY: manifest.secretKey,
    SFTP_SESSION_REDIS_URL: `redis://localhost:6379/${manifest.redisDb}`,
    E2E_PORT: String(manifest.backendPort),
    E2E_FRONTEND_PORT: String(manifest.frontendPort),
    // preview 监督器的记账本，落在证据区（slot 镜像目录之外，收尾 rmSync 不会连证据一起删）：
    // 每次 preview 结束的 pid/code/signal/存活时长都在里面，掉线那一轮的形状靠它对质。
    E2E_PREVIEW_LOG: path.join(path.dirname(manifest.logFile), `preview-slot${manifest.index}.log`),
    CI: '1',
  }
}

/**
 * 把「并行轮测出来的总时长」折回串行等价量，只用于 autoSlots。
 * 为什么需要：LPT 分桶只看相对权重（缩放不影响），但 autoSlots 拿绝对总量反推并行度；
 * 时长表一旦来自 pool 自己的 merged.json（单价含争用），总量就被系统性抬高 ⇒ 每轮多开一个 slot
 * ⇒ 争用更重 ⇒ 下一轮总量更高，是个自我强化的反馈环。实测：串行基线 1054s，N=4 轮 merged.json 是 1404s。
 */
export const SERIAL_REF_PER_SPEC_MS = 2890   // 2026-10-14 串行全量实测单价（只计通过用例）

export function normalizeTotalMs(rawTotalMs, perSpecMs, refPerSpecMs = SERIAL_REF_PER_SPEC_MS) {
  if (!perSpecMs || perSpecMs <= 0 || !rawTotalMs) return rawTotalMs
  return rawTotalMs * (refPerSpecMs / perSpecMs)
}

/**
 * 看门狗的掉线判定：单次探测失败不算掉线。
 * 实测教训：N=4 满载时一次 150ms 的 connect 探测会超时，于是把活着的 4 个 slot 全报成「掉线」
 * （那一轮只有 2 条红、verdict MEASURED ⇒ 谎报）。判死必须满足：连续 LIVENESS_MISSES 次探不到，
 * 且该 slot 的子进程还没退出（退出了端口关闭是正常收尾，不是事故）。
 */
export const LIVENESS_MISSES = 2
export const LIVENESS_TIMEOUT_MS = 1_500

export function nextLivenessState({ misses = 0, dead = false }, probeOpen, childAlive) {
  if (dead || !childAlive) return { misses, dead, done: true }
  if (probeOpen) return { misses: 0, dead: false }
  const next = misses + 1
  return next >= LIVENESS_MISSES ? { misses: next, dead: true } : { misses: next, dead: false }
}

/**
 * 调用方透传给 Playwright 的额外参数（如 `--project=P0 --grep=@p0`）。
 * 池的文件参数走 `--` 之后，两者混在一起会把开关当成文件分进桶（affected 就是这么拼的），
 * 所以另开一条通道，并在这里把关 —— 编排器用 shell 起 npx，不安全 token 一律拒绝。
 */
export function parsePassthrough(str) {
  const toks = String(str ?? '').trim().split(/\s+/).filter(Boolean)
  for (const t of toks) {
    if (/["'`$&|;<>\\()\n]/.test(t)) throw new Error(`透传参数含不安全字符：${t}`)
  }
  return toks
}

/**
 * 红文件的自动复跑判级（用户 2026-10-15 拍：门禁仍要求零真红，但负载抖动要自动消化）。
 * 输入是第一轮报红的文件清单 + 每个文件「独占一个 slot 复跑」的结果，输出三级：
 *   confirmed   复跑仍红 ⇒ 真红，门禁拦
 *   loadFlakes  复跑绿 ⇒ 判为满载抖动，记 flake 不记真红（台账里可见，不静默丢弃）
 *   unresolved  复跑本身崩池 / 用例压根没跑上 / 结果缺失 ⇒ 保守算红，绝不因「没验成」而放行
 */
export function classifyReds(redFiles, recheckResults) {
  const byFile = new Map((recheckResults ?? []).map((r) => [r.file, r]))
  const confirmed = [], loadFlakes = [], unresolved = []
  for (const f of [...new Set(redFiles ?? [])].sort()) {
    const r = byFile.get(f)
    if (!r || r.infra || r.specs === 0) unresolved.push(f)
    else if (r.red) confirmed.push(f)
    else loadFlakes.push(f)
  }
  return { confirmed, loadFlakes, unresolved, countsBlock: confirmed.length + unresolved.length > 0 }
}

/**
 * 单 slot 健康判定：区分「有用例红」与「服务半路死了导致的成片红」。
 * 实测依据：一次 N=4 轮里两个 slot 的 preview+后端在开跑约 1 分钟后失联，
 * 该轮报出 155 unexpected、效率 1.21 —— 当成真实结果发出去就是假信号。
 * 三条判据任一命中：连接级错误成堆（refused ≥5）、红占该 slot 用例数一半以上且绝对数 ≥20、
 * **一条用例都没跑成（specs = 0）**。
 *
 * 第三条是 2026-10-21 补的：那一轮 3 个 slot 的 Django 都在启动期死于
 * `OpenBLAS error: Memory allocation still failed` ⇒ `webServer was not able to start`，
 * 池汇总出「用例 0 · 单价 0.00s/例 · unexpected 0」，而旧判据看的是红率与拒连数 ——
 * 两者都是 0 ⇒ 判成 `MEASURED`。一轮什么都没测不能算一次测量。
 */
export function classifySlotHealth({ specs = 0, unexpected = 0, refusedCount = 0 }) {
  if (specs === 0) return 'INFRA'
  if (refusedCount >= 5) return 'INFRA'
  const share = unexpected / specs
  if (unexpected >= 20 && share >= 0.5) return 'INFRA'
  return 'OK'
}

/** 整轮结论：任一 slot 判 INFRA ⇒ 本轮指标不可信（不进时间序列、不参与门禁） */
export function roundVerdict(slotReports) {
  const infra = slotReports.filter((r) => classifySlotHealth(r) === 'INFRA').map((r) => r.slot)
  return { verdict: infra.length ? 'VOID (infra)' : 'MEASURED', infraSlots: infra }
}

/**
 * 走 `npx playwright test --list --reporter=json` 的产物，得到本轮对账用的文件表与**计划用例数**。
 * GATE-1 修复（2026-11-30）：截断判据的计划源曾经是 `stats.expected − setupSpecs`，但
 * `stats.expected` 是 JSON reporter 按结局分桶的**通过数**（expected/unexpected/flaky/skipped 四桶，
 * Playwright 源码 `for (const test of this.suite.allTests()) ++report.stats[test.outcome()]`）——
 * 红与 skip 只会把它压到执行数之下，「执行 < 计划」永不成立（实测轮 013950-61200：
 * list 计划 649 = merged.specs 649，而 stats.expected 只有 630）。真计划数只有 --list 通路给得出。
 * 口径与编排器 IO 壳里的 realTests()/statsOf() 一致（`allFiles()` 那份 ad-hoc walk 已在 eebba0c5 并进本函数）：
 * - `fixtures/` 的条目不进文件表也不计数 —— auth.setup 属 setup project，每个 slot 进程自己跑，
 *   当业务文件分桶只会污染分区（实测 slot2 因此多摊一个「文件」）；
 * - 计数单位 = **含 ≥1 条非 setup 测试的 spec 条目**（一条 file::title 记 1）：执行侧 statsOf
 *   对 spec 条目 `specs++`，同一条用例命中多个业务 project（@p0 又 @p1）也只算 1 —— 计划侧若按
 *   tests 条数计会虚高 ⇒ 假红；
 * - `onlyFiles`（可选）把两者收窄到「本轮实际会跑的文件集」，--files= / --only-slot 的收窄轮
 *   计划数与执行数因此仍同基数可比。
 * list JSON 缺 suites 时退化为空表 —— 真实轮 fail-closed（无计划不开跑）由调用方 IO 壳把关。
 */
export function listPlan(listJson, onlyFiles) {
  const wanted = onlyFiles ? new Set(onlyFiles) : null
  const files = new Set()
  let planned = 0
  const walk = (s) => {
    for (const x of s.suites ?? []) walk(x)
    for (const sp of s.specs ?? []) {
      if (!sp.file || sp.file.startsWith('fixtures/')) continue
      if (wanted && !wanted.has(sp.file)) continue
      files.add(sp.file)
      if ((sp.tests ?? []).some((t) => t.projectId !== 'setup')) planned++
    }
  }
  for (const s of listJson?.suites ?? []) walk(s)
  return { files: [...files], planned }
}

/**
 * 计划闸（纯函数）：真实轮**没有可对账的计划就不该起 slot**。返回 null = 放行，返回字符串 = 拒起理由。
 *
 * 为什么 0 计划也算「没有计划」（2026-11-30 复核 F2）：`--list` 成功但一条业务用例都没数出来
 * （`E2E_PW_ARGS="--project=setup" node scripts/e2e_pool.mjs --slots=2 --dry-run` 就是这个形状：
 * 2026-11-30 实测打「文件 0 · 计划用例 0 · 计划 slot 0」而退 0；同一 env 去掉 `--dry-run` 则拒起）、
 * testDir/标签改动、选择器拼错，旧条件 `plannedSpecs === 0 && runFiles.length` 因 `runFiles=[]` 整条被跳过，于是走完整轮：
 * buckets=[] ⇒ perSlot=[] ⇒ `roundVerdict([])`=MEASURED ⇒ 0 个 slot 什么都 breaches 不到 ⇒
 * `poolExitCode` 三臂全不触发 ⇒ **退 0，并用一份 0 例的 merged.json 覆盖 latest/**，
 * 夜跑拿那一份复盘 ⇒ 假绿。这条退化链的每一环都由
 * `frontend/test/unit/e2ePoolSkipRegistry.spec.ts` 逐环钉住（含「poolExitCode 事后判不出来」）。
 *
 * `--dry-run` 一律放行：它不产出退出码也不写盘，而 `node scripts/e2e_pool.mjs --slots=2 --dry-run`
 * 是本仓的自证命令，给它新增失败等于废掉自证通路。收窄轮（`--files=`）文件表对不上计划 ⇒ 同样拒起。
 *
 * @param {{dryRun?: boolean, plannedSpecs?: number|null, files?: string[], runFiles?: string[]}} input
 * @returns {string | null} 拒起 slot 的理由；null 表示放行
 */
export function planGuard({ dryRun = false, plannedSpecs, files = [], runFiles = [] }) {
  if (dryRun) return null
  if (plannedSpecs == null) {
    return `没有 list 计划产物（文件 ${files.length} · 会跑 ${runFiles.length}）⇒ 截断无从对账，拒起 slot（fail-closed）`
  }
  if (Number.isFinite(plannedSpecs) && plannedSpecs > 0) return null
  return `--list 在 ${files.length} 个文件（本轮会跑 ${runFiles.length} 个）上数出 0 条计划用例`
    + ' ⇒ 产物与会跑文件表脱节（选择器/testDir 拼错就是这个形状），拒起 slot（fail-closed）'
}

/** 台账键：`file::title` 是 expected-skips.json 与运行期 JSON 之间唯一的公共形状。 */
export function skipKeyOf(file, title) {
  return `${file}::${title}`
}

/**
 * skip 白名单（`frontend/e2e/helpers/expected-skips.json`）的形状契约，返回 `file::title` 键集合。
 * 任何一条不合规当场抛（2026-11-30 复核 F1/F4b）：
 *  - 顶层必须是数组，每条必须是对象；
 *  - `file`/`title` 必须是非空字符串 —— 旧实现缺字段时会拼出 `undefined::undefined`，
 *    那条豁免永远对不上却看不出来（健康轮被对账判成未登记 skip ⇒ 退 1）；
 *  - **两个字段禁的字符不同**（2026-11-30 收尾 item6 拍板）：
 *      · `file` 禁 `*`、`?`、`[` —— 它是路径位，`[abc]` 是货真价实的 glob 字符类，
 *        写在台账里就是在暗示「整目录/整族已豁免」，而对账永远匹配不上，那是假安全感；
 *      · `title` 只禁 `*`、`?`，**字面 `[` 放行**。理由：对账的唯一动作是 `allowedKeys.has(`${file}::${title}`)`
 *        （见 skipRegistryReport），纯 `Set.has` 在整串字面上比，没有任何一处把台账键当模式展开 ⇒
 *        标题里的 `[` 既不会匹配第二条用例，也不会让豁免失效，禁它只剩摩擦：本仓有 3 条既有标题带
 *        `[B3A-…]` 标记（现量命令 `grep -rn "test('" frontend/e2e --include=*.spec.ts | grep -c "\["` = 3，
 *        都在 `frontend/e2e/data/duplicate-keep.spec.ts:254/330/361`），禁了就永远登记不了永久 skip。
 *    标题真正的坑不是方括号而是**运行期插值**（`${}` 让台账键跟着 env 变）—— 那条仍由
 *    `renderer-memory` 的静态标题 + `e2ePoolSkipRegistry.spec.ts` 的标题实参扫描钉着（收尾 item4）。
 *    单独的 `]` 两个字段都放过（没有 glob 起始就没有字符类）。
 *
 * **调用时机**：编排器必须在 plan 阶段（起 slot 之前）调用它。跑完 11–25min 才在 `merged.json`
 * 写盘前抛的话，整轮证据被丢弃、`latest/` 留着上一轮，夜跑只能报「无 merged.json 产物」这种误导性理由。
 *
 * @param {unknown} raw 已解析的 JSON（数组）
 * @returns {Set<string>} 精确匹配用的键集合
 */
export function validateSkipRegistry(raw) {
  if (!Array.isArray(raw)) throw new Error('expected-skips.json 顶层必须是数组（[{file,title}, …]）')
  const keys = new Set()
  raw.forEach((entry, i) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`expected-skips.json 第 ${i} 条不是对象：${JSON.stringify(entry)}`)
    }
    for (const field of ['file', 'title']) {
      const v = entry[field]
      if (typeof v !== 'string' || !v.trim()) {
        throw new Error(`expected-skips.json 第 ${i} 条的 ${field} 不是非空字符串（缺字段会拼出 undefined::… 这类永远匹配不上的键）`)
      }
      // file 连 `[` 一起禁、title 只禁 `*`/`?` —— 判据差异的完整理由见上面的 docblock（item6）。
      const banned = field === 'file' ? /[*?[]/ : /[*?]/
      if (banned.test(v)) {
        throw new Error(`expected-skips.json 第 ${i} 条的 ${field} 含通配/方括号字符（${v}）⇒ 对账是精确 file::title 匹配，通配条目一条都豁免不了`)
      }
    }
    keys.add(skipKeyOf(entry.file, entry.title))
  })
  return keys
}

/**
 * 从**已解析**的运行期 Playwright JSON（slot 的 results.json / 复跑产物）折叠 skip 条目。
 * 口径与 `scripts/e2e_pool.mjs` 的 `statsOf` 完全一致（所以两者必须共用本函数，别留第二份 walk）：
 *  - 只认非 setup project 的测试（`projectId !== 'setup'`，即 realTests 那条排除）；
 *  - 计数单位是**测试**：一条用例命中两个业务 project（@p0 又 @p1）留两条同键条目 —— 与
 *    Playwright 自己的 `stats.skipped` 同单位（实测轮 013950-61200：收集 21 == stats.skipped 21）；
 *  - 纯 setup project 整条被 skip 时不进台账（`--only-slot`/崩池那种没跑上的不算业务台账），
 *    这一条会造成 collected < stats.skipped ⇒ 全量轮由 skipRegistryReport 的 `floor` 直接判硬失败
 *    （收尾 item1 的复核前提：`grep -c "test.skip\|test.fixme" frontend/e2e/fixtures/auth.setup.ts` = 0
 *    ⇒ 全量轮合法的 collected − stats.skipped 就是 0），
 *    收窄轮才只打 drift 建议行。
 *
 * @param {any} json 运行期 JSON reporter 产物
 * @returns {Array<{file: string, title: string}>}
 */
export function collectedSkips(json) {
  const skips = []
  const walk = (s) => {
    for (const x of s.suites ?? []) walk(x)
    for (const sp of s.specs ?? []) {
      for (const t of sp.tests ?? []) {
        if (t.projectId === 'setup') continue
        if ((t.results ?? []).some((r) => r.status === 'skipped')) skips.push({ file: sp.file, title: sp.title })
      }
    }
  }
  for (const s of json?.suites ?? []) walk(s)
  return skips
}

/**
 * skip 对账的判据（纯函数，2026-11-30 复核 F4 + 收尾 item1）：把「本轮实际 skip 的条目」与「台账键集合」
 * 两头对齐，四个方向都报出来：
 *  - `unexplained` 未登记的 skip（**硬失败**：新增静默跳过必须显式登记）；
 *  - `unused` 登记了但本轮没 skip（**建议行**：台账陈旧，不是本轮的问题。复跑真实轮 013950-61200
 *    恰好剩 1 条 `data/file-list-sort-filter.spec.ts::@p2 表头筛选-产品下拉…`，那一轮它没 skip）；
 *  - `drift` = 收集条数 − `statsSkipped`（观测值；不给 `statsSkipped` 时为 null）；
 *  - `floor` 口径**硬下限**（非 null 即**硬失败**）：只对全量轮判，专治「reporter 形状变了 ⇒
 *    `collectedSkips` 一条都收不到」这只 fail-open 洞。那一刻 `unexplained` 是空数组、
 *    `unused` 只是建议 ⇒ 整条 skip 对账静默通过，健康轮与瞎掉轮长得一模一样。
 *    三条触发条件（前提「全量轮合法 drift = 0」的可复现命令见 collectedSkips 的头注）：
 *      ① `fullRun` 但 `statsSkipped` 不是有限数字（没有基准 = 无从校验，fail-closed）；
 *      ② `statsSkipped > 0` 而收集到 0 条（形状变化的典型形状，`unexplained` 恒空）；
 *      ③ 其余任何 `收集 ≠ stats.skipped` 的全量轮（差值进理由文字）。
 *    收窄轮（`--only-slot` / `--files=`）不判 floor —— 那些桶压根没跑，两边**不同基数**，不可比不等于失败；
 *    壳必须显式打「本轮未对账」，不许拿 floor=null 冒充对账通过。
 *
 * 匹配是**精确** `file::title`，没有前缀/通配的第二种解释（复核验证过：把对账写成 `startsWith`
 * 也能过当时的整套单测 ⇒ 由 `e2ePoolSkipRegistry.spec.ts` 用前缀条目与通配条目两条钉死）。
 * 两侧键都去重排序：同一个问题不该被吹成两个。
 *
 * @param {Array<{file: string, title: string}>} reportedSkips 各 slot 收集的 skip（= merged.skips）
 * @param {Set<string>} allowedKeys `validateSkipRegistry` 的产物
 * @param {{statsSkipped?: number, fullRun?: boolean}} [opts] `statsSkipped` = Playwright 自己分桶的 skipped
 *   总数（drift 与 floor 的公共基准）；`fullRun` = 本轮是否全量轮，**缺省按全量算**（漏传落在严的一边）
 * @returns {{unexplained: string[], unused: string[], drift: number | null, floor: string | null}}
 */
export function skipRegistryReport(reportedSkips, allowedKeys, { statsSkipped, fullRun = true } = {}) {
  const allowed = allowedKeys ?? new Set()
  const seen = new Set()
  const unexplained = new Set()
  let collected = 0
  for (const s of reportedSkips ?? []) {
    collected++
    const k = skipKeyOf(s.file, s.title)
    seen.add(k)
    if (!allowed.has(k)) unexplained.add(k)
  }
  const drift = statsSkipped == null ? null : collected - statsSkipped
  return {
    unexplained: [...unexplained].sort(),
    unused: [...allowed].filter((k) => !seen.has(k)).sort(),
    drift,
    floor: fullRun ? skipFloorReason(collected, statsSkipped, drift) : null,
  }
}

/** 全量轮的口径下限理由；可对账 ⇒ null。收窄轮不调用（基数不同，见 skipRegistryReport 的 docblock）。 */
function skipFloorReason(collected, statsSkipped, drift) {
  if (!Number.isFinite(statsSkipped)) {
    return '全量轮没给出 stats.skipped 基准 ⇒ 台账收集数无从校验（忘传参不等于关掉口径下限），按硬失败处理（fail-closed）'
  }
  if (collected === 0 && statsSkipped > 0) {
    return `Playwright 分桶报 ${statsSkipped} 条 skip 而台账收集到 0 条 ⇒ reporter 形状变了 / collectedSkips 口径失效：`
      + '此刻 unexplained 恒空，白名单外的 skip 可以整批隐形，按硬失败处理（不再是建议行）'
  }
  if (drift !== 0) {
    return `全量轮台账收集 ${collected} 条 ≠ Playwright stats.skipped ${statsSkipped} 条（差 ${drift}）`
      + ' ⇒ 对账基数与 reporter 分桶脱节，未登记 skip 可能整批看不见，按硬失败处理'
  }
  return null
}

/**
 * N 份 per-slot JSON 的统计合并。
 * 墙钟是并发的 ⇒ 取最长 slot 而不是求和；效率 = Σ通过时长/墙钟 ≈ 实际达到的并行度。
 * 单价只统计通过用例：秒失败的 duration≈0，计入分母会让崩池轮算出比健康轮更好看的数字。
 */
export function mergeRunStats(reports) {
  let specs = 0, passCount = 0, passMs = 0, wallMs = 0, setupSpecs = 0
  const skips = []
  const stats = { expected: 0, unexpected: 0, flaky: 0, skipped: 0 }
  for (const r of reports) {
    specs += r.specs ?? 0
    passCount += r.passCount ?? 0
    passMs += r.passMs ?? 0
    wallMs = Math.max(wallMs, r.wallMs ?? 0)
    setupSpecs += r.setupSpecs ?? 0
    for (const s of r.skips ?? []) skips.push(s)
    for (const k of Object.keys(stats)) stats[k] += r.stats?.[k] ?? 0
  }
  return {
    specs, passCount, passMs, wallMs, stats, setupSpecs, skips,
    perSpecMs: passCount ? passMs / passCount : 0,
    efficiency: wallMs ? passMs / wallMs : 0,
    slots: reports.length,
  }
}

/**
 * 池的退化闸口。只有全量轮（调用方没给文件表 **且** 没 `--only-slot`）才套退化阈值；
 * affected 的模块子集用 specs/效率阈值会必然误报。
 * 同一个 `fullRun` 也喂给 skipRegistryReport 的口径下限（收尾 item2）：「本轮是不是全量」
 * 在壳里只许有一份判据，两处各写一遍迟早漂。
 */
export function poolGateOutcome(rep, slots, { fullRun }) {
  if (!fullRun || isVoided(rep)) {
    return { gated: !!fullRun, hard: [], advisory: [], exitCode: 0 }
  }
  const breaches = gateBreaches(rep, slots)
  const hard = breaches.filter((b) => b.hard)
  const advisory = breaches.filter((b) => !b.hard)
  return { gated: true, hard, advisory, exitCode: hard.length ? 1 : 0 }
}

/**
 * 池的退出码决策。抽成纯函数是为了能被 T2 钉住 —— 决策链原来只活在
 * `scripts/e2e_pool.mjs` 的 IO 壳里，顺序把判据关掉（复跑绿遮蔽硬门槛）没人发现。
 *
 * 优先级：崩池(3) > 复跑判出真红(1) > 硬门槛(1) > 未解释的 slot 退出码 / 白名单外 skip / skip 口径下限(1)
 *        > 执行数 < 计划数(1) > 复跑只判出抖动(0) > 原始信号。
 * 硬门槛排在「抖动放行」**之前**：红文件复跑转绿只能解释 unexpected 那部分，
 * 解释不了墙钟 / 用例数 / flake 累计超标（`flakeTotal` 本来就含 `loadFlakes`）。
 * GATE-1（2026-11-30）：复跑绿同样解释不了「非零退出但没有红文件佐证」的 slot、
 * 白名单外的 skip、以及 specs 少于 --list 计划数（listPlan）的截断轮 —— 三条都拦在放行之前。
 * 收尾 item1：`skipFloor`（`skipRegistryReport().floor`，理由字符串或 null）同档排在抖动放行之前 ——
 * 台账一条 skip 都没收集到时 `unexplainedSkips` 是 0，只靠它拦不住「对账本身瞎掉」的轮子。
 * 计划数**不是 stats.expected**：那是按结局分桶的通过数，红/skip 只会把它压到执行数之下，
 * 拿它对账这条 arm 恒绿（见 listPlan 的头注，实测轮 013950-61200：649 计划 vs 630 通过）。
 */
/**
 * 本轮要不要生成 HTML 报告：默认**不生成**。
 * 报告只是诊断产物，不该拦住已经跑完的门禁（2026-12-05 实测上一轮统计已落盘、端口已释放，
 * 命令却卡在 merge-reports 不返回）。只有显式 `--html`（true）或 `LQDP_E2E_HTML=1/true`
 * 才开 —— 只认这两个来源，避免第三种「看起来该出报告」的隐式规则。
 */
export function htmlReportRequested(flag, env = {}) {
  if (flag === true) return true
  const v = String(env.LQDP_E2E_HTML ?? '').trim().toLowerCase()
  return v === '1' || v === 'true'
}

export function poolExitCode({
  verdict, recheck, gate, codes = [], unexpected = 0,
  unexplainedCodes = [], plannedSpecs, executedSpecs, unexplainedSkips = 0, skipFloor = null,
}) {
  if (verdict !== 'MEASURED') return 3
  if (recheck?.countsBlock) return 1
  if (gate?.exitCode) return 1
  if (unexplainedCodes.length || unexplainedSkips > 0 || skipFloor) return 1
  if (plannedSpecs != null && executedSpecs != null && executedSpecs < plannedSpecs) return 1
  if (recheck) return 0
  return codes.some((c) => c !== 0) ? 1 : (unexpected > 0 ? 1 : 0)
}
