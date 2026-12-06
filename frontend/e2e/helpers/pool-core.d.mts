// frontend/e2e/helpers/pool-core.d.mts
// pool-core.mjs 的类型面。**SlotManifest 的字段就是 slot.json 的形状** ——
// TS 侧（e2e/helpers/slot.ts）从这里 import type，契约只有一份声明。
import type { GateBreach, GateReport } from './nightly-gates.mjs'
export interface SlotPortPair {
  backend: number
  frontend: number
}

export interface SlotManifest {
  index: number
  backendPort: number
  frontendPort: number
  dataDir: string
  tempDir: string
  dbPath: string
  mediaDir: string
  systemConfigFile: string
  slotFile: string
  authDir: string
  downloadsDir: string
  blobDir: string
  jsonOut: string
  logFile: string
  templateDbPath: string
  templateMediaDir: string
  redisDb: number
  secretKey: string
}

export interface SlotStats {
  expected?: number
  unexpected?: number
  flaky?: number
  skipped?: number
}

/** 单个 slot 的 JSON reporter 统计（由编排器从 results.json 折算而来） */
export interface SlotReport {
  specs?: number
  passCount?: number
  passMs?: number
  wallMs?: number
  stats?: SlotStats
  /**
   * 本轮收集到的 skip 条目，**计数单位是测试（test），不是 spec**：同一条用例命中两个业务 project
   * （@p0 又 @p1）就是两条同键条目 —— 与 Playwright 自己的 `stats.skipped` 同单位
   * （实测轮 013950-61200：收集 21 == stats.skipped 21；`e2ePoolSkipRegistry.spec.ts` 的双 project 夹具
   * 钉的是「1 条 spec 条目 ⇒ 2 条 skip」）。键的**形状**才是 `file::title`（expected-skips.json 的登记键），
   * 单位与键形状是两件事（收尾 item5 订正的就是这句话）。
   */
  skips?: SkipEntry[]
  /** tests 全部 projectId === 'setup' 的 spec 条目数（观测字段；计划数已改走 listPlan，不再拿它扣减） */
  setupSpecs?: number
}

export interface SkipEntry {
  file: string
  title: string
}

export interface MergedStats {
  specs: number
  passCount: number
  passMs: number
  /** 并发 ⇒ 最长 slot 的跨度，不是求和 */
  wallMs: number
  stats: Required<SlotStats>
  /**
   * 各 slot setupSpecs 之和 —— **纯观测字段**：eebba0c5 起计划数改由 `listPlan(--list JSON)` 数出，
   * 不再拿它扣减；判级通路（`poolExitCode` / `poolGateOutcome` / `e2e_nightly.mjs` 的 `parseMerged`）
   * 都不读它，它只为「setup project 到底跑了几条」留一条取证线索。
   */
  setupSpecs: number
  /** 各 slot skip 条目汇总 = skip 对账的**输入**（编排器把它直接交给 `skipRegistryReport`，不留第二条通路） */
  skips: SkipEntry[]
  /**
   * list 通路的计划用例数（截断对账的基准）。**由编排器在写盘前挂上**（`e2e_pool.mjs` 的
   * `merged.plannedSpecs`），`mergeRunStats` 本身不产出 ⇒ 可选；收窄 dry-run 那轮是 null。
   */
  plannedSpecs?: number | null
  /** 只计通过用例；秒失败的 duration≈0，计入分母会让崩池轮算出更好看的数字 */
  perSpecMs: number
  /** Σ通过时长 / 墙钟 ≈ 实际达到的并行度 */
  efficiency: number
  slots: number
}

export declare const SLOT_BACKEND_BASE: number
export declare const SLOT_FRONTEND_BASE: number
export declare const DEFAULT_SLOTS: number
export declare const MAX_SLOTS: number
export declare const SLOT_TARGET_MS: number
/** 2026-10-14 串行全量实测单价（只计通过用例），用作 autoSlots 的等价参照 */
export declare const SERIAL_REF_PER_SPEC_MS: number

/** 把并发轮测出的总时长折回串行等价量；单价缺失/为 0 时原样返回 */
export declare function normalizeTotalMs(rawTotalMs: number, perSpecMs?: number, refPerSpecMs?: number): number

export interface LivenessState {
  misses: number
  dead: boolean
}

export declare const LIVENESS_MISSES: number
export declare const LIVENESS_TIMEOUT_MS: number
/** 连续 LIVENESS_MISSES 次探不到才算掉线；子进程已退出或已判死则冻结状态（收尾关端口不是事故） */
export declare function nextLivenessState(
  s: Partial<LivenessState>,
  probeOpen: boolean,
  childAlive: boolean,
): LivenessState & { done?: boolean }

export interface RecheckResult {
  file: string
  red: boolean
  infra: boolean
  specs?: number
}

export interface RedClassification {
  confirmed: string[]
  loadFlakes: string[]
  unresolved: string[]
  countsBlock: boolean
}

/** 红文件独占 slot 复跑后的三级判级：真红 / 负载抖动 / 悬而未决（后者保守算红，不因"没验成"放行） */
export declare function classifyReds(redFiles: string[], results: RecheckResult[]): RedClassification

export interface SlotHealth {
  slot: number
  specs: number
  unexpected: number
  refusedCount: number
}

/** 'INFRA' = 连接级错误成堆，或红占该 slot 用例数过半且绝对数 ≥20 ⇒ 指标不可信 */
export declare function classifySlotHealth(h: Partial<SlotHealth>): 'INFRA' | 'OK'
export declare function roundVerdict(reports: Array<Partial<SlotHealth>>): {
  verdict: 'VOID (infra)' | 'MEASURED'
  infraSlots: number[]
}

export declare function autoSlots(totalMs: number, cap?: number): number

export declare function allocatePortBlock(
  n: number,
  isTaken: (port: number) => boolean,
  baseBackend?: number,
  baseFrontend?: number,
): SlotPortPair[]

export declare function partitionFiles(
  files: string[],
  durationsMs: Record<string, number>,
  n: number,
): string[][]

export declare function assertSafeRelPath(p: string): string

/** --list JSON 的套件树节点（JSON reporter 产物中 listPlan 读取的字段；多余字段容忍） */
export interface ListSuiteNode {
  title?: string
  specs?: Array<{ title?: string; file?: string; tests?: Array<{ projectId?: string }> }>
  suites?: ListSuiteNode[]
}

export interface ListPlanResult {
  /** 将进桶的业务文件表（排除 fixtures/，与旧 allFiles() 同口径） */
  files: string[]
  /** 计划用例数：含 ≥1 条非 setup 测试的 spec 条目数（与 statsOf 的执行单位一致） */
  planned: number
}

/**
 * --list 通路的文件表 + 计划用例数（截断对账的计划源）。
 * **不是 stats.expected** —— 那是按结局分桶的通过数，红/skip 只会把它压到执行数之下（实测轮 013950-61200：649 计划 vs 630 通过）。
 * listJson 缺失退化为空表；真实轮的 fail-closed 由编排器 IO 壳把关。
 */
export declare function listPlan(
  listJson: ListSuiteNode | null | undefined,
  onlyFiles?: readonly string[] | null,
): ListPlanResult

export interface PlanGuardInput {
  dryRun?: boolean
  /** `listPlan(...).planned`；收窄 dry-run 那轮没有 list 产物 ⇒ null（真实轮 null 就是拒起） */
  plannedSpecs?: number | null
  /** 本轮进桶的文件表（只为理由文字服务） */
  files?: string[]
  /** 本轮真会跑的文件表（`--only-slot` 的那一只桶）：计划数按它算 */
  runFiles?: string[]
}

/**
 * 计划闸（GATE-1 F2）：真实轮没有可对账的计划（0 条业务用例，或压根没有 list 产物）⇒ 返回拒起 slot 的理由。
 * 0 计划轮走完整条链每一环都判绿（`roundVerdict([])`=MEASURED、0 slot breaches 不到、`poolExitCode` 三臂不触发），
 * 所以必须拦在起 slot 之前。`dryRun` 一律放行（不产出退出码也不写盘）。
 */
export declare function planGuard(input: PlanGuardInput): string | null

/** skip 台账键：`file::title`，expected-skips.json 与运行期 JSON 唯一的公共形状 */
export declare function skipKeyOf(file: string, title: string): string

/**
 * expected-skips.json 的形状契约（GATE-1 F1/F4b + 收尾 item6），返回精确匹配用的键集合。
 * 顶层非数组、条目非对象、`file`/`title` 不是非空字符串 ⇒ 当场抛。
 * 通配字符按字段分两档：**`file` 禁 `*`/`?`/`[`，`title` 只禁 `*`/`?`**（对账是 `Set.has` 在整串字面上比，
 * 标题里的 `[` 冒充不了模式；本仓 3 条既有标题带 `[B3A-…]`，禁了就登记不了）。理由全文在 `pool-core.mjs`。
 * 编排器**必须在 plan 阶段（起 slot 之前）**调用：坏台账跑完 11–25min 才抛的话，整轮证据被丢、
 * `latest/merged.json` 留着上一轮，夜跑只会报「无 merged.json 产物」那种误导性理由。
 */
export declare function validateSkipRegistry(raw: unknown): Set<string>

/**
 * 从**已解析**的运行期 Playwright JSON 折叠 skip 条目（GATE-1 F4c）。
 * 计数单位是**测试**（一条用例命中两个业务 project ⇒ 两条同键条目），与 Playwright `stats.skipped` 同单位
 * （实测轮 013950-61200：21 == 21）。纯 setup 条目被 skip 时不进台账，代价是全量轮的 collected < stats.skipped
 * —— 那正是 `skipRegistryReport().floor` 要拦的形状（auth.setup 里没有 skip，合法漂移为 0）。
 */
export declare function collectedSkips(json: unknown): SkipEntry[]

export interface SkipRegistryReportResult {
  /** 未登记的 skip 键（去重排序）⇒ 硬失败 */
  unexplained: string[]
  /** 登记了但本轮没 skip 的键（台账陈旧）⇒ 只打建议行 */
  unused: string[]
  /** 收集条数 − `statsSkipped`（口径漂移观测值）；没给 `statsSkipped` 时为 null */
  drift: number | null
  /**
   * 口径**硬下限**的失败理由（null = 可对账）⇒ 非空即拦退出码（收尾 item1）。
   * 只在全量轮判：`statsSkipped` 缺基准、收集 0 而分桶 >0、或两边不等。
   * 收窄轮恒 null（不同基数不可比），壳必须另行打「本轮未对账」，不许拿 null 冒充通过。
   */
  floor: string | null
}

/**
 * skip 对账判据（GATE-1 F4 + 收尾 item1）：**精确** `file::title` 匹配，无前缀/通配语义，
 * unexplained / unused / drift / floor 四个方向都报出来（软硬不同，见各字段）。
 */
export declare function skipRegistryReport(
  reportedSkips: readonly SkipEntry[] | null | undefined,
  allowedKeys: ReadonlySet<string> | null | undefined,
  opts?: { statsSkipped?: number | null; fullRun?: boolean },
): SkipRegistryReportResult

export interface ParsedArgs {
  /** `--` 之后的原始参数（文件路径等） */
  files: string[]
  /** 未在 defaults 里声明过的 token：调用方应当拒绝而不是忽略 */
  unknown: string[]
  [key: string]: string | boolean | undefined | string[] | unknown
}

export declare function parseArgs(argv: string[], defaults?: Record<string, unknown>): ParsedArgs

/** 透传给 Playwright 的开关（走 E2E_PW_ARGS，不混进 `--` 后的文件表）；含 shell 元字符就抛 */
export declare function parsePassthrough(str?: string): string[]

export declare function buildSlotManifest(args: {
  index: number
  ports: SlotPortPair
  slotRoot: string
  templateRoot: string
  redisDb: number
  secretKey: string
  /** 共享 blob 目录：`merge-reports` 只接受一个目录参数 */
  blobRoot?: string
  /** run.log / results.json 的落脚处：必须**在 slot 目录之外**，否则收尾清理会把证据一起删掉 */
  evidenceRoot?: string
}): SlotManifest

export declare function slotEnv(
  manifest: SlotManifest,
  baseEnv?: Record<string, string | undefined>,
): Record<string, string | undefined>

export declare function mergeRunStats(reports: SlotReport[]): MergedStats

/** 池的退化闸口结果：affected 子集 gated=false；崩池轮 gated=true 但 hard/advisory 为空 */
export interface PoolGateOutcome {
  gated: boolean
  hard: GateBreach[]
  advisory: GateBreach[]
  exitCode: 0 | 1
}

/** 只有全量轮（调用方没给文件表）才套退化阈值；硬门槛非空即 exitCode=1 */
export declare function poolGateOutcome(
  rep: GateReport,
  slots: number,
  opts: { fullRun: boolean },
): PoolGateOutcome

export interface PoolExitInput {
  /** 'MEASURED' 之外一律视为崩池（重跑才是结论） */
  verdict: string
  /** 复跑判级；无红文件时为 null */
  recheck?: RedClassification | null
  /** `poolGateOutcome` 的结果；affected 档/崩池轮 exitCode=0 */
  gate?: Pick<PoolGateOutcome, 'exitCode'> | null
  /** 各 slot 子进程退出码 */
  codes?: number[]
  /** `merged.stats.unexpected`（无复跑判级时的原始红数） */
  unexpected?: number
  /** 未被「红文件全部复跑判绿」解释的非零 slot 退出码（GATE-1） */
  unexplainedCodes?: number[]
  /** 计划用例数 = `listPlan(--list JSON)` 的 planned（**不是 stats.expected**，那是通过数）；
   * 真实轮缺 list 产物或计划数为 0 时，编排器在起 slot 之前由 `planGuard` 直接抛（fail-closed），
   * 所以带着 null/0 走到这里的只有收窄 dry-run 那种不判退出码的轮 */
  plannedSpecs?: number | null
  /** 执行用例数 = merged.specs */
  executedSpecs?: number | null
  /** 不在 expected-skips.json 台账内的 skip **键数**（= `skipRegistryReport().unexplained.length`，同键已去重） */
  unexplainedSkips?: number
  /**
   * skip 口径**硬下限**的失败理由（= `skipRegistryReport().floor`，null = 可对账）。
   * 非空即拦（收尾 item1）：`unexplainedSkips` 在「reporter 形状变了、一条 skip 都没收集到」时是 0，
   * 单靠它拦不住瞎掉的对账。排在「复跑只判出抖动 ⇒ 放行」**之前**。
   */
  skipFloor?: string | null
}

/** 池的退出码：崩池 3 / 真红、硬门槛、未解释项（含 skip 口径下限）、执行数<计划数 1 / 复跑只判出抖动 0 / 其余按原始信号判 */
export declare function poolExitCode(input: PoolExitInput): 0 | 1 | 3

/** 是否生成 HTML 报告：默认 false，只有 `--html` 或 `LQDP_E2E_HTML=1/true` 才 true */
export declare function htmlReportRequested(flag?: boolean, env?: Record<string, string | undefined>): boolean
