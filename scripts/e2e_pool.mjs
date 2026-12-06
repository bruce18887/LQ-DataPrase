#!/usr/bin/env node
/**
 * e2e_pool — 并行全量的唯一入口。
 *
 * 流程：预铸 TEMP 模板（库 + 种子 media）→ 按实测时长 LPT 分区 → 起 N 个
 * 「1 进程 = 1 worker = 1 slot」的 Playwright 子进程 → 自算统计合并 + 官方 merge-reports 出 HTML。
 *
 * 每个 slot 的隔离面（全部靠 env，见 pool-core.slotEnv）：
 *   DJANGO_SETTINGS_MODULE=config.settings.e2e_slot + LQDP_E2E_SLOT_DIR=<slot>
 *   → 独立的 db.sqlite3（模板拷贝）/ media（模板的硬链镜像）/ temp / .auth / .downloads
 *   → 独立的 Django 与 preview 端口对、独立的 SECRET_KEY、独立的 Redis db index
 * 判据：docs/superpowers/specs/2026-10-14-e2e-slot-pool-parallel-design.md
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MAX_SLOTS, SERIAL_REF_PER_SPEC_MS, SLOT_BACKEND_BASE, SLOT_FRONTEND_BASE,
  allocatePortBlock, assertSafeRelPath, autoSlots, buildSlotManifest, classifyReds, classifySlotHealth, collectedSkips,
  listPlan, mergeRunStats, planGuard, skipRegistryReport, validateSkipRegistry,
  LIVENESS_MISSES, LIVENESS_TIMEOUT_MS, nextLivenessState,
  htmlReportRequested, normalizeTotalMs, parseArgs, parsePassthrough, partitionFiles, poolExitCode, poolGateOutcome,
  roundVerdict, slotEnv,
} from '../frontend/e2e/helpers/pool-core.mjs'

// Windows 上 npx/npm 是 .cmd，必须经 cmd.exe 起；一律用 argv 数组而不是拼 shell 字符串 ——
// 文件路径来自 CLI，拼字符串就是命令注入面（assertSafeRelPath 是第一道，argv 是第二道）。
const CMD = process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe'
const runTool = (tool, args, opts) => spawnSync(CMD, ['/c', tool, ...args], { shell: false, ...opts })
const captureTool = (tool, args, opts) => execFileSync(CMD, ['/c', tool, ...args], { shell: false, ...opts })

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FRONTEND = path.join(ROOT, 'frontend')
const PY = process.env.PYTHON_BIN || path.join(ROOT, '.venv', 'Scripts', 'python.exe')
// 短基址是硬要求：Django 对 sqlite 也执行 63 字符库名检查（P0 实测 89 字符直接拒绝 migrate）
const E2E_BASE = process.env.LQDP_E2E_ROOT || 'C:\\lqdp-e2e'
const TEMPLATE = path.join(E2E_BASE, 'template')
const SLOTS_ROOT = path.join(E2E_BASE, 'slots')
const PW_EXTRA = parsePassthrough(process.env.E2E_PW_ARGS)   // 调用方透传给 Playwright 的开关（走 env，不混进 `--` 后的文件表）
// skip 台账：它坏掉 = 对账失去基准（F1），所以读取点在 plan 阶段而不是收尾（见 readSkipRegistry）。
const EXPECTED_SKIPS = path.join(ROOT, 'frontend', 'e2e', 'helpers', 'expected-skips.json')
const RUN_ID = new Date().toISOString().slice(11, 19).replace(/:/g, '') + `-${process.pid}`
const PORT_SPAN = 60
// HTML 报告是可选产物，给固定上限：卡住就树杀，别把跑完的门禁挂在这里（2026-12-05 事故）。
const HTML_REPORT_TIMEOUT_MS = 120_000
// 基址会进 cmd 的 argv 与 Django 的库名：空格/引号/元字符一律拒绝，别让它变成解析歧义
if (/["'`$&|<>\s]/.test(E2E_BASE) || path.join(E2E_BASE, 'template', 'db.sqlite3').length > 63) {
  throw new Error(`LQDP_E2E_ROOT 不可用：需无空格引号且拼出的库名 ≤63 字符（Django 对 sqlite 也查），当前 ${E2E_BASE}`)
}
const log = (...a) => console.log('[pool]', ...a)

const ARGS = parseArgs(process.argv.slice(2), {
  slots: 'auto', 'timeout-min': '25', 'only-slot': undefined, 'dry-run': false, 'keep-slots': false, html: false,
})
if (ARGS.unknown.length) {
  console.error(`[pool] 未知参数：${ARGS.unknown.join(' ')} —— 拒绝启动。拼错的开关不能当成没写（--slots=1 被忽略过一次，等于偷偷改了并行度）`)
  process.exit(2)
}
const bare = (p) => p.replace(/^e2e[\\/]/, '')
const FILES = ARGS.files.map(bare)

const netBlock = {}
const taken = (port) => netBlock[port] === true

/** 绊线：仓库根 `media/` 必须不存在。
 *
 * 它是 Storage Layout v2 迁移前搁浅在仓库根的副本（722MB）。池里所有 dj() 子进程都走
 * `config.settings.e2e_slot` + `LQDP_E2E_SLOT_DIR`，`MEDIA_ROOT` 因此只可能落在模板或 slot
 * 目录下；串行跑同样不落仓库根（数据面 = `test/e2e-data`）。这个目录一旦重新出现，
 * 就是有进程按 `development` 档解析了 `MEDIA_ROOT` —— 立刻停，别把 722MB 请回来。
 */
function assertNoRepoMedia(when) {
  const root = path.join(ROOT, 'media')
  if (fs.existsSync(root)) {
    throw new Error(`${when}：仓库根 media/ 又存在了（${root}）—— 有进程把 MEDIA_ROOT 指回仓库根，停止起 slot 并查那条通路`)
  }
}

function dj(args, env) {
  return execFileSync(PY, ['manage.py', ...args], {
    cwd: ROOT, env: { ...env, PYTHONIOENCODING: 'utf-8' }, encoding: 'utf-8', timeout: 900_000, maxBuffer: 128e6,
  })
}

/** 模板：库 + 种子 media 全在短基址下。配置文件里的 data_dir 在 e2e_slot 档下完全惰性
 *  （该档不调导入期重定向），留着只当「万一被 development 档读到也别搬东西」的防御。 */
function buildTemplate() {
  assertNoRepoMedia('铸模板前')
  fs.mkdirSync(path.join(TEMPLATE, 'temp'), { recursive: true })
  const cfg = path.join(TEMPLATE, 'system-config.json')
  fs.writeFileSync(cfg, JSON.stringify({ data_dir: ROOT }), 'utf-8')
  const env = {
    ...process.env, DJANGO_SETTINGS_MODULE: 'config.settings.e2e_slot', LQDP_E2E_SLOT_DIR: TEMPLATE,
    LQDP_SYSTEM_CONFIG_FILE: cfg, SECRET_KEY: 'e2e-template-not-used',
  }
  const t0 = Date.now()
  dj(['migrate', '--noinput'], env)
  dj(['seed_users'], env)
  dj(['seed_test_data', '--refresh'], env)
  // WAL：只拷主文件会丢 -wal 里的内容 ⇒ 先 TRUNCATE checkpoint 落盘，再清 sidecar
  dj(['shell', '-c', "from django.db import connection as c; c.cursor().execute('PRAGMA wal_checkpoint(TRUNCATE)'); print('ok')"], env)
  for (const s of ['-wal', '-shm', '-journal']) { const p = path.join(TEMPLATE, 'db.sqlite3' + s); if (fs.existsSync(p)) fs.rmSync(p) }
  assertNoRepoMedia('铸模板后')
  log(`模板就绪 ${((Date.now() - t0) / 1000).toFixed(1)}s → ${TEMPLATE}（仓库根 media/ 始终不存在）`)
}

/** 每 slot：新建自己的目录 → 拷库 → 硬链镜像 media → 写 config → 写 slot.json */
function prepareSlot(m) {
  fs.rmSync(m.dataDir, { recursive: true, force: true })   // 只删本次 RUN_ID 下自己造的目录
  for (const dir of [m.tempDir, m.authDir, m.downloadsDir, m.blobDir, path.dirname(m.mediaDir),
    path.dirname(m.jsonOut), path.dirname(m.logFile)]) fs.mkdirSync(dir, { recursive: true })
  fs.copyFileSync(m.templateDbPath, m.dbPath)
  const mirror = (src, rel = '') => {
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const from = path.join(src, e.name), to = path.join(m.mediaDir, rel, e.name)
      if (e.isDirectory()) { fs.mkdirSync(to, { recursive: true }); mirror(from, path.join(rel, e.name)) }
      else fs.linkSync(from, to)   // 硬链：不占磁盘、删除只摘本 slot 的目录项
    }
  }
  fs.mkdirSync(m.mediaDir, { recursive: true })
  if (fs.existsSync(m.templateMediaDir)) mirror(m.templateMediaDir)
  fs.writeFileSync(m.systemConfigFile, JSON.stringify({ data_dir: ROOT }), 'utf-8')
  fs.writeFileSync(m.slotFile, JSON.stringify(m, null, 2), 'utf-8')
}

/**
 * 给 LPT 定权的 per-file 通过时长 + 那份数据的单价。
 * 优先串行 results.json（无争用）；只有 pool 产物时用 merged.json，并把它含争用的单价带回去，
 * 交给 normalizeTotalMs 折回串行等价量 —— 否则 autoSlots 会顺着「争用抬高单价」越开越多 slot。
 */
function latestDurations() {
  const base = path.join(ROOT, 'tasks', 'e2e-nightly')
  if (!fs.existsSync(base)) return { byFile: {}, perSpecMs: 0 }
  const dirs = fs.readdirSync(base).filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d)).sort().reverse()
  for (const d of dirs) {
    for (const name of ['merged.json', 'results.json']) {
      const p = path.join(base, d, name)
      if (!fs.existsSync(p)) continue
      try {
        const j = JSON.parse(fs.readFileSync(p, 'utf-8'))
        if (name === 'merged.json' && j.files && Object.keys(j.files).length) {
          return { byFile: j.files, perSpecMs: j.perSpecMs ?? 0 }
        }
        const out = {}
        let passMs = 0, passCount = 0
        const walk = (s) => {
          for (const x of s.suites ?? []) walk(x)
          for (const sp of s.specs ?? []) {
            let ms = 0
            for (const t of realTests(sp)) for (const r of t.results ?? []) if (r.status === 'passed') { ms += r.duration; passCount++; passMs += r.duration }
            if (ms) out[sp.file] = (out[sp.file] ?? 0) + ms
          }
        }
        for (const s of j.suites ?? []) walk(s)
        if (Object.keys(out).length) return { byFile: out, perSpecMs: passCount ? passMs / passCount : 0 }
      } catch { /* 坏 JSON 就往下找一轮 */ }
    }
  }
  return { byFile: {}, perSpecMs: 0 }
}

/**
 * 跑一次 `--list --reporter=json` 并把解析结果交回（GATE-1 修复：文件表与计划用例数都从这份
 * 产物走 pool-core.listPlan 的纯函数折叠，IO 壳里不再留第二份 ad-hoc walk）。
 * 排除口径（fixtures/、纯 setup 条目）的唯一事实来源在 listPlan，与 realTests()/statsOf 一致。
 * PW_EXTRA 一并透传：E2E_PW_ARGS 带 --grep/--project 做次级选择时，计划数必须跟着同一选择器收窄，
 * 否则拿全量计划对账子集执行必然假红；给 --list 传文件表在 Windows 上会撑爆 8k 命令行，故不收窄。
 */
function listJsonOf() {
  const out = captureTool('npx', ['playwright', 'test', '--list', '--reporter=json', ...PW_EXTRA],
    { cwd: FRONTEND, encoding: 'utf-8', maxBuffer: 128e6 })
  return JSON.parse(out.slice(out.indexOf('{')))
}

function parseSlots(raw, totalMs) {
  if (raw === undefined || raw === 'auto') return autoSlots(totalMs)
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--slots 需为 ≥1 整数或 auto，收到 ${raw}`)
  return Math.min(n, MAX_SLOTS)
}

async function prefetchPorts() {
  const ports = []
  for (let i = 0; i < PORT_SPAN; i++) ports.push(SLOT_BACKEND_BASE + i, SLOT_FRONTEND_BASE + i)
  await Promise.all([...new Set(ports)].map(async (p) => {
    netBlock[p] = await new Promise((res) => {
      const s = net.connect(p, '127.0.0.1')
      s.setTimeout(150)
      s.on('connect', () => { s.destroy(); res(true) })
      s.on('error', () => res(false))
      s.on('timeout', () => { s.destroy(); res(false) })
    })
  }))
}

/**
 * 到点必须**树杀**。Windows 上 `child` 是 `cmd /c npx playwright test …`，
 * `child.kill('SIGKILL')` 只掀掉 cmd 自己：Playwright runner、它起的 vite、
 * `manage.py runserver`（每个 commit ~876 MB）全部继续活着 —— 实测一轮 25min 超时池
 * 留下 4 个 runserver + 6 个 node ≈ 5 GB，下一轮的 Node 在启动 250ms 就
 * `JavaScript heap out of memory`（撞的是 Commit Limit，不是空闲物理内存）。
 * 崩池轮的现场于是变成下一轮的负载源，是个自我强化的坑。
 */
function killSlotTree(child) {
  try {
    if (process.platform === 'win32') {
      spawnSync(CMD, ['/c', 'taskkill', '/PID', String(child.pid), '/T', '/F'], { shell: false })
    } else {
      child.kill('SIGKILL')
    }
  } catch { /* 已退出 */ }
}

/**
 * 有界的外部命令：到点树杀（同 killSlotTree 的理由），返回 { code, timedOut }。
 * 只给可选步骤用 —— 测试本身仍由 runSlot 管，别把两套超时混在一起。
 */
function runBounded(tool, args, { cwd, timeoutMs, stdio = 'inherit' }) {
  return new Promise((resolve) => {
    const child = spawn(CMD, ['/c', tool, ...args], { cwd, shell: false, stdio })
    let timedOut = false
    const killer = setTimeout(() => { timedOut = true; killSlotTree(child) }, timeoutMs)
    child.on('close', (code) => { clearTimeout(killer); resolve({ code: code ?? 1, timedOut }) })
  })
}

function runSlot(m, files, timeoutMs, aliveFlags) {
  const out = fs.openSync(m.logFile, 'w')
  // reporter 与输出路径由 playwright.config 在 slot 模式下给出（blob/json 的目录只能走 reporter 选项）
  const args = ['playwright', 'test', ...files.map((f) => assertSafeRelPath(`e2e/${f}`)), '--workers=1', ...PW_EXTRA]
  fs.writeSync(out, `$ cmd /c npx ${args.join(' ')}\n(cwd=${FRONTEND}) (ports ${m.backendPort}/${m.frontendPort}) (slotDir=${m.dataDir})\n\n`)
  return new Promise((resolve) => {
    const child = spawn(CMD, ['/c', 'npx', ...args], {
      cwd: FRONTEND, shell: false, stdio: ['ignore', out, out],
      env: { ...slotEnv(m, process.env), E2E_SKIP_BUILD: '1' },
    })
    const killer = setTimeout(() => { killSlotTree(child) }, timeoutMs)
    child.on('close', (code) => { clearTimeout(killer); fs.closeSync(out); if (aliveFlags) aliveFlags.set(m.index, false); resolve(code ?? 1) })
  })
}

/**
 * 一条 spec 在本进程里真正跑起来的非 setup 测试。
 * 注意：运行期 JSON 的 spec 条目**没有** projectIds 字段（那是 --list 才有的），
 * 用它过滤会一个都不排除 ⇒ 每 slot 多算 2 条 auth.setup（实测把 386 报成 388/392）。
 */
function realTests(sp) {
  return (sp.tests ?? []).filter((t) => t.projectId !== 'setup')
}

function statsOf(jsonPath) {
  if (!fs.existsSync(jsonPath)) return null
  let j
  try { j = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) } catch { return null }
  let specs = 0, passCount = 0, passMs = 0, refusedCount = 0, setupSpecs = 0
  const files = {}
  const redSet = new Set()
  const countRefused = (t) => {
    for (const r of t.results ?? []) for (const e of r.errors ?? []) {
      if (/ERR_CONNECTION_REFUSED|ECONNREFUSED|ERR_CONNECTION_RESET/.test(String(e.message || ''))) refusedCount++
    }
  }
  const walk = (s) => {
    for (const x of s.suites ?? []) walk(x)
    for (const sp of s.specs ?? []) {
      const tests = realTests(sp)
      if (!tests.length) {
        // 纯 setup project 的 spec：不进用例数，单独计数仅作观测（计划数已改走 listPlan，不再扣减）
        if ((sp.tests ?? []).length && sp.tests.every((t) => t.projectId === 'setup')) setupSpecs++
        continue
      }
      specs++
      for (const t of tests) {
        countRefused(t)
        for (const r of t.results ?? []) if (r.status === 'passed') {
          passCount++; passMs += r.duration
          files[sp.file] = (files[sp.file] ?? 0) + r.duration
        }
      }
      // 「所有 attempt 都没过」才算红文件（重试后过的算 flaky，交给 stats.flaky）
      if (tests.some((t) => (t.results ?? []).length
        && t.results.at(-1).status === 'failed'
        && !t.results.some((r) => r.status === 'passed'))) redSet.add(sp.file)
    }
  }
  for (const s of j.suites ?? []) walk(s)
  // skip 条目走 pool-core.collectedSkips（与 Playwright stats.skipped 同单位，T2 已钉 F4c），别在这里再写一份 walk
  const skips = collectedSkips(j)
  return { specs, passCount, passMs, wallMs: j.stats?.duration ?? 0, stats: j.stats ?? {}, files, refusedCount, redFiles: [...redSet], skips, setupSpecs }
}

/**
 * skip 台账的读取（F1）：解析 + `validateSkipRegistry` 的形状校验，返回精确匹配用的键集合。
 * **在 plan 阶段调用**（起 slot 之前）：文件缺失/坏 JSON/条目缺字段/含通配 ⇒ 当场抛，
 * 而不是跑完 11–25min 才在 `merged.json` 写盘前抛 —— 那会丢掉整轮证据、`latest/` 留着上一轮，
 * 夜跑（`scripts/e2e_nightly.mjs:279` 那档）只能报「无 merged.json 产物」这种误导性理由。
 * dry-run 也读：几十毫秒、不写盘，坏台账在任何档上都该先红。
 */
function readSkipRegistry() {
  let raw
  try { raw = JSON.parse(fs.readFileSync(EXPECTED_SKIPS, 'utf-8')) }
  catch (e) { throw new Error(`读不到/解析不了 skip 台账 ${EXPECTED_SKIPS}：${e.message}`) }
  return validateSkipRegistry(raw)
}

/**
 * 服务存活看门狗：崩池轮的教训就是「后端 12:44:19 静音，没人知道，直到读完 155 条红」。
 * 每 20s 探一次每个 slot 的 backend/preview 端口，掉线就当场记下时刻。
 */
function probePortOpen(port) {
  return new Promise((res) => {
    const s = net.connect(port, '127.0.0.1')
    s.setTimeout(LIVENESS_TIMEOUT_MS)
    s.on('connect', () => { s.destroy(); res(true) })
    s.on('error', () => res(false))
    s.on('timeout', () => { s.destroy(); res(false) })
  })
}

/**
 * 掉线时刻的进程现场。
 *
 * 崩池轮「为什么死」定不下来，缺的不是时刻（看门狗给得出）而是**那一刻的进程表**：
 * 事后 tasklist 只能看到幸存者，看不到是谁把 preview 的 node 摘掉的、它的父进程是谁。
 * 这里在判死的当场落一份 node/python/cmd 的 PID+父 PID+创建时刻，加上该端口的 netstat 状态。
 * 采集本身不是判据，失败就打一行日志，绝不影响判定与退出码。
 */
function captureDeathSnapshot(logFile, label, port) {
  const file = path.join(path.dirname(logFile), `dead-${label}.txt`)
  const parts = [`# 掉线现场 ${label} @ ${new Date().toISOString()}`]
  const ps = "Get-CimInstance Win32_Process -Filter \"Name='node.exe' OR Name='python.exe' OR Name='cmd.exe'\"" +
    ' | Select-Object ProcessId,ParentProcessId,CreationDate,Name | ConvertTo-Csv -NoTypeInformation'
  try {
    parts.push('===== 进程表（node/python/cmd） =====',
      execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf-8', timeout: 20_000 }).trim())
  } catch (e) { parts.push(`===== 进程表采集失败: ${e.message} =====`) }
  try {
    const all = execFileSync('netstat', ['-ano'], { encoding: 'utf-8', timeout: 20_000 })
    const hits = all.split('\n').filter((l) => l.includes(`:${port}`))
    parts.push(`===== netstat 含 :${port} 的行 =====`, hits.join('\n').trim() || `(无任何行 ⇒ 端口连 TIME_WAIT 都没留)`)
  } catch (e) { parts.push(`===== netstat 采集失败: ${e.message} =====`) }
  try { fs.writeFileSync(file, parts.join('\n'), 'utf-8') } catch (e) { log(`掉线现场写入失败: ${e.message}`) }
  return file
}

/**
 * 服务存活看门狗。两条防误报：单次探测不算数（满载时 150ms 会假超时），
 * 且子进程已经正常退出的 slot 不再判死（端口关闭是收尾不是事故）。
 */
function startLivenessWatch(manifests, aliveFlags) {
  const state = new Map()
  for (const m of manifests) {
    state.set(`slot${m.index}:backend:${m.backendPort}`, { misses: 0, dead: false, m, kind: 'backend' })
    state.set(`slot${m.index}:preview:${m.frontendPort}`, { misses: 0, dead: false, m, kind: 'preview' })
  }
  const t0 = Date.now()
  const timer = setInterval(async () => {
    for (const [key, st] of state) {
      if (st.dead || !aliveFlags.get(st.m.index)) continue
      const port = Number(key.split(':').at(-1))
      st.state = nextLivenessState(st.state ?? { misses: 0, dead: false }, await probePortOpen(port), true)
      if (st.state.dead) {
        st.dead = true
        const label = `slot${st.m.index}-${st.kind}-${port}`
        const childAlive = aliveFlags.get(st.m.index)
        log(`⏱ ${label} 连续 ${LIVENESS_MISSES} 次探不到，开跑后 ${((Date.now() - t0) / 1000).toFixed(0)}s`
          + `（该 slot 的 playwright 子进程${childAlive ? '仍在跑 ⇒ 红是环境造成的' : '已退出 ⇒ 端口关闭是收尾'}）`)
        log(`   现场 → ${captureDeathSnapshot(st.m.logFile, label, port)}`)
      }
    }
  }, 20_000)
  if (timer.unref) timer.unref()
  return () => clearInterval(timer)
}

/**
 * 红文件自动复跑判级：每个红文件独占一个 slot 重跑一遍（一批最多 MAX_SLOTS 个，分批串行）。
 * 判据与理由见 pool-core.classifyReds —— 门禁仍要求零真红，但「一隔离就绿」的负载抖动不该拦轮子。
 */
async function runRecheck(redFiles) {
  const out = []
  for (let start = 0; start < redFiles.length; start += MAX_SLOTS) {
    const batch = redFiles.slice(start, start + MAX_SLOTS)
    await prefetchPorts()
    const ports = allocatePortBlock(batch.length, taken)
    const tag = `${RUN_ID}-recheck${Math.floor(start / MAX_SLOTS)}`
    const manifests = ports.map((p, i) => buildSlotManifest({
      index: i, ports: p, slotRoot: path.join(SLOTS_ROOT, tag, `slot${i}`), templateRoot: TEMPLATE,
      redisDb: 30 + i, secretKey: `e2e-recheck-${i}-${RUN_ID}-padded-to-32bytes`,
      blobRoot: path.join(SLOTS_ROOT, tag, 'blob'), evidenceRoot: path.join(SLOTS_ROOT, tag),
    }))
    manifests.forEach(prepareSlot)
    const aliveFlags = new Map(manifests.map((m) => [m.index, true]))
    const stopWatch = startLivenessWatch(manifests, aliveFlags)
    await Promise.all(manifests.map((m, i) => runSlot(m, [batch[i]], 10 * 60_000, aliveFlags)))
    stopWatch()
    manifests.forEach((m, i) => {
      const file = batch[i]
      const st = statsOf(m.jsonOut)
      if (!st) { out.push({ file, red: true, infra: true, specs: 0 }); log(`↻ ${file} 复跑没出 JSON ⇒ 悬而未决（保守算红）`); return }
      const infra = classifySlotHealth({
        specs: st.specs, unexpected: st.stats?.unexpected ?? 0, refusedCount: st.refusedCount,
      }) === 'INFRA'
      const red = st.redFiles.includes(file)
      out.push({ file, red, infra, specs: st.specs })
      log(`↻ ${file} 独占 slot${i} 复跑：${infra ? '该轮崩池 ⇒ 悬而未决' : red ? '仍红 ⇒ 真红' : '绿 ⇒ 判为负载抖动'}`)
    })
    manifests.forEach((m) => fs.rmSync(m.dataDir, { recursive: true, force: true }))
  }
  return out
}

async function main() {
  const t0 = Date.now()
  await prefetchPorts()
  const { byFile: durations, perSpecMs: basisPerSpec } = latestDurations()
  const only = ARGS.onlySlot === undefined ? null : Number(ARGS.onlySlot)
  // 台账在 plan 阶段就读并校验（F1）：坏台账必须被起 slot 之前的这一抛挡住，而不是跑完整轮才在写盘前炸。
  const allowedSkips = readSkipRegistry()
  // list 通路一份产物两用：文件表（全量轮）+ 计划用例数（截断对账，判据在 pool-core.listPlan）。
  // GATE-1 修复：旧对账拿 stats.expected 当计划 —— 那是**通过数**（实测轮 013950-61200：
  // list 计划 649 = merged.specs 649，expected 只有 630），红/skip 只会把它压到执行数之下，
  // 「执行 < 计划」永不成立 ⇒ 截断判据恒绿。真实轮没有 list 产物就没有对账 ⇒ 直接抛（fail-closed，
  // 起 slot 前就死，比跑完 25 分钟再判不可信便宜）；收窄 dry-run 不判退出码，跳过并显式打日志。
  let listJson = null
  if (FILES.length && ARGS.dryRun) {
    log(`--files= 收窄档的 dry-run ⇒ 跳过 list 通路，本轮不做计划数对账（dry-run 不产出退出码）`)
  } else {
    listJson = listJsonOf()
  }
  const files = FILES.length ? FILES : listPlan(listJson).files
  const unweighted = files.filter((f) => !((durations[f] ?? 0) > 0)).length
  const rawTotalMs = files.reduce((a, f) => a + (durations[f] ?? 0), 0)
  // 分桶只看相对权重（缩放不影响），slot 数看折算后的串行等价总量
  const totalMs = normalizeTotalMs(rawTotalMs, basisPerSpec)
  const buckets = partitionFiles(files, durations, parseSlots(ARGS.slots, totalMs)).filter((b) => b.length)
  // 计划数与执行数同基数：只对账「本轮真会跑的文件表」—— --only-slot 就是那一只桶，
  // 收窄/部分轮因此可比，不需要「悄悄跳过 arm」（--only-slot 的其余桶没 JSON，判级在 verdict 之前先崩池）。
  const runFiles = (only === null ? buckets : [buckets[only] ?? []]).flat()
  const plannedSpecs = listJson === null ? null : listPlan(listJson, runFiles).planned
  // F2（2026-11-30 复核）：0 计划 / 无计划 = 没有对账基准 ⇒ 真实轮一律拒起（旧条件还带 `&& runFiles.length`，
  // 于是「--list 数出 0 条业务用例」这个最坏形状反而绕过闸门，一路跑到 0 slot → MEASURED → 退 0 → 用
  // 0 例 merged.json 覆盖 latest/）。判据与那条退化链的理由都在 pool-core.planGuard。
  const planIssue = planGuard({ dryRun: ARGS.dryRun, plannedSpecs, files, runFiles })
  if (planIssue) throw new Error(planIssue)
  log(`文件 ${files.length} · 计划用例 ${plannedSpecs ?? 'n/a（收窄 dry-run）'} · 加权总量 ${(totalMs / 1000).toFixed(0)}s`
    + (basisPerSpec ? `（原始 ${(rawTotalMs / 1000).toFixed(0)}s ÷ 争用系数 ${(basisPerSpec / SERIAL_REF_PER_SPEC_MS).toFixed(2)}）` : '')
    + ` · 计划 slot ${buckets.length}`
    + (Object.keys(durations).length
      ? (unweighted ? `（${unweighted}/${files.length} 文件无权重 ⇒ 按文件数轮转）` : '')
      : '（无夜跑 JSON ⇒ 按文件数均分）'))
  if (ARGS.dryRun) {
    buckets.forEach((b, i) => log(`slot${i}: ${b.length} 文件 · ${(b.reduce((a, f) => a + (durations[f] ?? 0), 0) / 1000).toFixed(0)}s`))
    return 0
  }

  buildTemplate()
  // 构建输出必须接住：失败时 stdio:'ignore' 会让错误一个字都不留（实测撞过一次无从判因）
  const built = runTool('npm', ['run', 'build'], { cwd: FRONTEND, encoding: 'utf-8' })
  if (built.status !== 0) {
    const detail = `${built.stderr || ''}${built.stdout || ''}`.split('\n').filter(Boolean).slice(-12).join('\n  ')
    throw new Error(`前端构建失败（exit=${built.status}）：\n  ${detail || '无输出'}`)
  }

  const ports = allocatePortBlock(buckets.length, taken)
  const blobRoot = path.join(SLOTS_ROOT, RUN_ID, 'blob')   // 共享：merge-reports 只接受一个目录
  const evidenceRoot = path.join(SLOTS_ROOT, RUN_ID)       // 日志与 JSON 住在 slot 目录之外
  // 密钥要 ≥32 字节：PyJWT 对 HMAC-SHA256 短密钥**每次签发/校验都打一条 InsecureKeyLengthWarning**，
  // 实测每条用例刷 4 行进 run.log —— 取证日志被噪声淹没（而 run.log 正是崩池轮唯一的现场）。
  const manifests = ports.map((p, i) => buildSlotManifest({
    index: i, ports: p, slotRoot: path.join(SLOTS_ROOT, RUN_ID, `slot${i}`), templateRoot: TEMPLATE,
    redisDb: 12 + i, secretKey: `e2e-slot-${i}-${RUN_ID}-padded-to-32bytes`, blobRoot, evidenceRoot,
  }))
  manifests.forEach(prepareSlot)
  const prepareMs = Date.now() - t0

  const timeoutMs = Number(ARGS['timeout-min']) * 60_000
  const started = Date.now()
  const aliveFlags = new Map(manifests.map((m) => [m.index, true]))
  const stopWatch = startLivenessWatch(manifests, aliveFlags)
  const codes = await Promise.all(manifests.map((m, i) =>
    (only !== null && Number(only) !== i) ? Promise.resolve(0) : runSlot(m, buckets[i], timeoutMs, aliveFlags)))
  stopWatch()
  const spanMs = Date.now() - started

  const perSlot = manifests.map((m, i) => ({ slot: i, ...(statsOf(m.jsonOut) ?? { missing: true }) }))
  const reports = perSlot.filter((r) => !r.missing)
  const health = perSlot.map((r) => (r.missing
    ? { slot: r.slot, specs: 0, unexpected: 0, refusedCount: 5 }      // 连 JSON 都没有 = 直接 INFRA
    : { slot: r.slot, specs: r.specs, unexpected: r.stats?.unexpected ?? 0, refusedCount: r.refusedCount ?? 0 }))
  const { verdict, infraSlots } = roundVerdict(health)
  const merged = mergeRunStats(reports)

  // 红文件自动复跑判级（只有整轮不是崩池时才做 —— 崩池轮的复跑同样不可信）
  let recheck = null
  const recheckStarted = Date.now()
  if (verdict === 'MEASURED') {
    const redFiles = [...new Set(perSlot.flatMap((r) => (r.missing ? [] : r.redFiles ?? [])))].sort()
    if (redFiles.length) {
      log(`${redFiles.length} 个红文件 ⇒ 逐文件独占 slot 复跑判级`)
      const results = await runRecheck(redFiles)
      recheck = { redFiles, results, ...classifyReds(redFiles, results) }
    }
  }
  const recheckMs = Date.now() - recheckStarted
  // GATE-1 对账（纯函数判据在 pool-core.poolExitCode，这里只算输入）：
  // ① 非零 slot 退出码必须被「该 slot 的红文件全部被复跑判成负载抖动」解释，否则记为未解释；
  // ② 计划用例数 plannedSpecs 已在起 slot 前由 list 通路数出（pool-core.listPlan，与执行侧
  //    statsOf 同单位）；少于它的执行数即整轮不可信。stats.expected 只是结局分桶的通过数，
  //    这里继续只作观测（merged.stats），不再充当计划源。
  // ③ skip 必须落在 expected-skips.json 台账内（精确 file::title，新增必须显式登记；台账本身在 plan
  //    阶段就已读取并校验 ⇒ 这里拿到的 allowedSkips 一定是可用键集合，见 readSkipRegistry）；
  // ④ 全量轮的台账**收集数**必须与 Playwright 自己分桶的 stats.skipped 相等，否则整条对账是瞎的
  //    （收集 0 条时 unexplained 恒空 ⇒ 白名单外 skip 可以整批隐形）⇒ pool-core 的 floor 直接拦。
  const explainedFiles = new Set(recheck?.loadFlakes ?? [])
  const unexplainedCodes = codes.flatMap((code, i) => {
    if (code === 0) return []
    const red = perSlot[i]?.redFiles ?? []
    if (red.length && red.every((f) => explainedFiles.has(f))) return []
    return [code]
  })
  const executedSpecs = merged.specs
  // 「本轮是不是全量轮」只有一份判据（收尾 item2）：--files= 与 --only-slot 都算收窄，
  // 分桶门禁与 skip 口径下限共用同一个布尔，各写一遍迟早漂。
  const fullRun = FILES.length === 0 && only === null
  // skip 对账（F4 + 收尾 item1）：判据在 pool-core.skipRegistryReport，这里只接线。基准取 merged.skips ——
  // mergeRunStats 汇总的正是各 slot 的 skips，与旧的 reports.flatMap 同一份数据，不留第二条通路。
  // 第三个实参两件都不能少：statsSkipped 是口径基准（删掉它 ⇒ drift 恒 null、floor 只会报「没基准」），
  // fullRun 决定两边是否同基数（删掉它 ⇒ 默认按全量算，收窄轮会被误拦）。
  const skipReport = skipRegistryReport(merged.skips, allowedSkips, { statsSkipped: merged.stats.skipped, fullRun })
  merged.files = reports.reduce((acc, r) => {
    for (const [f, ms] of Object.entries(r.files)) acc[f] = (acc[f] ?? 0) + ms
    return acc
  }, {})
  merged.wallMs = spanMs
  merged.slotsPlanned = buckets.length
  merged.runId = RUN_ID
  merged.verdict = verdict
  merged.infraSlots = infraSlots
  merged.health = health
  merged.recheck = recheck
  merged.plannedSpecs = plannedSpecs   // list 通路的计划数（对账基准，取证/趋势都读这个而不是 stats.expected）
  if (only !== null) merged.partial = true
  // `--only-slot` 只是分桶的 1/N 子集：所有 slot 的 spec 没都跑，阈值不适用
  const gate = poolGateOutcome(merged, buckets.length, { fullRun })
  merged.gate = { gated: gate.gated, hard: gate.hard, advisory: gate.advisory }
  const outDir = process.env.LQDP_E2E_OUTDIR || path.join(ROOT, 'tasks', 'e2e-pool', 'latest')
  fs.mkdirSync(outDir, { recursive: true })
  merged.stages = { prepareMs, mainMs: spanMs, recheckMs, reportMs: null, totalMs: null }
  fs.writeFileSync(path.join(outDir, 'merged.json'), JSON.stringify(merged, null, 2), 'utf-8')

  // 报告是可选产物：默认不生成，生成时也有上限。门禁的结论只取上面那份证据。
  const reportStarted = Date.now()
  if (!htmlReportRequested(ARGS.html, process.env)) {
    log(`HTML 报告按需生成，本轮跳过（需要时加 --html 或 LQDP_E2E_HTML=1；blob 在 ${blobRoot}）`)
  } else {
    const report = await runBounded('npx', ['playwright', 'merge-reports', blobRoot, '--reporter=html'],
      { cwd: FRONTEND, timeoutMs: HTML_REPORT_TIMEOUT_MS })
    if (report.timedOut) {
      log(`HTML 合并在 ${HTML_REPORT_TIMEOUT_MS / 1000}s 内没结束 ⇒ 已树杀（统计与退出码不受影响，blob 保留）`)
    } else if (report.code !== 0) {
      log(`HTML 合并失败（exit=${report.code}，统计与退出码不受影响）`)
    } else {
      log('HTML 报告已生成 → frontend/playwright-report')
    }
  }
  merged.stages.reportMs = Date.now() - reportStarted
  merged.stages.totalMs = Date.now() - t0
  fs.writeFileSync(path.join(outDir, 'merged.json'), JSON.stringify(merged, null, 2), 'utf-8')

  codes.forEach((c, i) => {
    if (c === 0) return
    // Playwright 有用例失败也是 exit 1 ⇒ 有 JSON 就只是「有红」，没 JSON 才是崩池/INFRA
    const infra = !fs.existsSync(manifests[i].jsonOut)
    log(`slot${i} EXIT=${c} ${infra ? 'INFRA：没产出 JSON，看日志' : '（有用例红，JSON 在）'}→ ${manifests[i].logFile}`)
  })
  log(`用例 ${merged.specs}（list 计划 ${plannedSpecs}） · 墙钟 ${(spanMs / 60000).toFixed(1)}min · 单价 ${(merged.perSpecMs / 1000).toFixed(2)}s/例`
    + ` · 效率 ${merged.efficiency.toFixed(2)}（目标 ≥${(0.7 * buckets.length).toFixed(1)}）`
    + ` · unexpected ${merged.stats.unexpected} · flaky ${merged.stats.flaky} · skipped ${merged.stats.skipped}`)
  log(`结论 ${verdict}` + (infraSlots.length
    ? ` —— slot${infraSlots.join('/slot')} 带连接级错误或红占比过半，指标不可信，别当退化读；现场已保留` : ''))
  if (gate.hard.length) log(`门禁硬门槛未过：${gate.hard.map((b) => b.message).join('; ')}`)
  if (gate.advisory.length) log(`趋势告警（不拦）：${gate.advisory.map((b) => b.message).join('; ')}`)
  if (recheck) {
    log(`复跑判级：真红 ${recheck.confirmed.length} · 负载抖动 ${recheck.loadFlakes.length} · 悬而未决 ${recheck.unresolved.length}`)
    if (recheck.loadFlakes.length) log(`  判为负载抖动（记 flaky，不拦门禁）：${recheck.loadFlakes.join(' ')}`)
    if (recheck.unresolved.length) log(`  悬而未决（复跑崩池或没跑上，保守算红）：${recheck.unresolved.join(' ')}`)
  }
  if (unexplainedCodes.length || skipReport.unexplained.length) {
    log(`未解释项：slot 退出码 ${unexplainedCodes.length} 个 · 白名单外 skip ${skipReport.unexplained.length} 条`
      + (skipReport.unexplained.length ? `（前 5 条：${skipReport.unexplained.slice(0, 5).join(' | ')}，需登记进 expected-skips.json）` : ''))
  }
  // 台账陈旧只作**建议行**（台账要维护，不是本轮不健康）⇒ 不进 poolExitCode 的任何输入。
  if (skipReport.unused.length) {
    log(`skip 台账陈旧（建议，不拦）：${skipReport.unused.length} 条登记的 skip 本轮没出现 ⇒ ${skipReport.unused.slice(0, 5).join(' | ')}`)
  }
  // 收尾 item1：全量轮的「收集数 ≠ stats.skipped」从建议行升为**硬失败**（判据在 pool-core.skipRegistryReport）。
  // 那一刻它压过下面的 drift 建议行：同一件事不能既报「不拦」又报「拦」。
  if (skipReport.floor) {
    log(`skip 台账口径下限（硬失败，拦退出码）：${skipReport.floor}`)
  } else if (skipReport.drift) {
    log(`skip 收集与 Playwright 分桶不一致（建议，不拦）：收集 ${merged.skips.length} 条 vs stats.skipped ${merged.stats.skipped}`
      + ' ⇒ setup project 的 skip 不进台账（见 pool-core.collectedSkips 的排除）')
  }
  if (!fullRun) {
    log(`skip 台账口径下限（收窄轮未对账，不代表对账通过）：--files=${FILES.length} 项 · --only-slot=${only}`
      + ` ⇒ merged.skips 只覆盖本轮那几只桶（收集 ${merged.skips.length} 条 vs 分桶 ${merged.stats.skipped} 条，不同基数不可比）`
      + '；台账内/外仍照常对账（白名单外的 skip 照旧拦）')
  }
  if (plannedSpecs != null && executedSpecs < plannedSpecs) {
    log(`截断：执行 ${executedSpecs} < list 计划 ${plannedSpecs}`
      + (only !== null ? `（--only-slot=${only}：只对账 slot${only} 的 ${runFiles.length} 文件桶）` : '')
      + ' ⇒ 整轮不可信，退 1')
  }
  log(`merged.json → ${path.join(outDir, 'merged.json')}`)
  log(`耗时：准备 ${(merged.stages.prepareMs / 1000).toFixed(1)}s · 主跑 ${(merged.stages.mainMs / 1000).toFixed(1)}s`
    + ` · 复跑 ${(merged.stages.recheckMs / 1000).toFixed(1)}s · 报告 ${(merged.stages.reportMs / 1000).toFixed(1)}s`
    + ` · 合计 ${(merged.stages.totalMs / 1000).toFixed(1)}s（stages 已写入 merged.json）`)
  // INFRA 轮不清现场：崩过一次就知道清掉日志有多误事（证据本身已在 slot 目录之外）
  if (ARGS.keepSlots || verdict !== 'MEASURED') log(`slot 镜像保留在 ${path.join(SLOTS_ROOT, RUN_ID)}`)
  else manifests.forEach((m) => fs.rmSync(m.dataDir, { recursive: true, force: true }))
  // 决策链住在 pool-core.mjs（纯函数，T2 钉住）：崩池 > 真红 > 硬门槛 > 未解释项 > 抖动放行
  return poolExitCode({
    verdict, recheck, gate, codes, unexpected: merged.stats.unexpected,
    unexplainedCodes, plannedSpecs, executedSpecs, unexplainedSkips: skipReport.unexplained.length,
    skipFloor: skipReport.floor,
  })
}

main().then((code) => process.exit(code)).catch((e) => { console.error('[pool] 失败:', e.message); process.exit(1) })
