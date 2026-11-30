// frontend/e2e/helpers/nightly-gates.mjs
// 夜间/收口全量轮的退化判据。**并行时代必须重标定**：争用会抬高单价同时压低墙钟，
// 拿串行时代「单价 >3.5s 判退化」过来必然误报（实测 N=4 干净轮单价 3.01~3.10s，
// 而被我并行敲 tsc 污染的那轮到 3.90s）。所以主信号换成墙钟 + 并行效率，单价退居次要并放宽。
// 阈值改这里，不留口头约定。

export const THRESHOLDS = {
  // 2026-11-28 四槽实测 12.3min（612 例、无权重按文件数均分，最重桶 199 例），留 22% 余量。
  // 挂死探测另有一道：单 slot `--timeout-min` 默认 25min 树杀，这里只做目标闸门。
  wallMs: 15 * 60_000,
  // 实测 N=4 干净轮 3.01~3.10s/例，留 ~45% 余量给争用波动；几轮夜间数据出来后再收紧。
  perSpecMs: 4_500,
  // 2026-11-30 重标定：`node scripts/e2e_pool.mjs --slots=2 --dry-run` 实测「文件 131 · 计划用例 651」，
  // 留 ~10.6% 余量（651 → 720）。上一档 660 是 2026-11-28 按 `--list` 614 例（含 2 setup、业务 612）
  // + ~8% 定的，到今天就只剩 9 例余量，而 1.0 整改批还要在 ~20 个任务里继续加 T3 断言 ——
  // 撞 ceiling 报的是「套件变大」这条**假退化**，会掩盖它本来要信号的真实东西（用例数失控）。
  // 改这个数前先重测，别引用本注释里的快照：
  //   仓库根 `node scripts/e2e_pool.mjs --slots=2 --dry-run` 看「计划用例 N」，
  //   或 frontend/ 下 `npx playwright test --list`（口径 = `pool-core.listPlan` 的非 setup 计数）。
  // 更老的 450 是 2026-10-15 的 384 例基线，已无参考价值。
  specs: 720,
  // 2026-11-30 抬到 8（依据引用修完 A/B 之后的实测轮）：
  //   基线 c8302689 与同日 Wave 1 收口轮：flake 6 = flaky 3 + 判负载抖动 3；
  //   A/B 修复后的两轮收口（--slots=4）：flake 6（flaky 1 + 负载抖动 5）与
  //   flake 8（flaky 3 + 负载抖动 5，触线未超）；多出的抖动文件随负载漂移
  //   （analysis/chart-filter-switches、analysis/serial-subset-panel 等）。
  //   三个反复出现的抖动文件：exports/exports.spec.ts、exports/grouped-export.spec.ts、
  //   settings/settings.spec.ts。
  //   复现：仓库根 `node scripts/e2e_pool.mjs --slots=4`，读池自己打印的「复跑判级」行。
  //   回退条件：那三个文件一旦被治掉，阈值回压到 6 —— 别让这条线变成抖动永久豁免；
  //   若 8 再次触线，先治抖动文件，不再继续抬线。
  flakes: 8,              // = Playwright flaky + 复跑判为负载抖动的文件数
  efficiencyFloorFactor: 0.7,   // Σ通过时长/墙钟 ≥ 0.7×N，否则「并行在空转」
}

/** 崩池轮（服务失联导致成片红）什么都不判：它的指标全部不可信，结论是"重跑"。 */
export function isVoided(rep) {
  return !!rep && (rep.verdict === 'VOID (infra)' || rep.voidInfra === true)
}

/**
 * 拦门禁的"真红"数。有复跑判级时 = confirmed + unresolved（"没验成"保守算红，
 * 绝不因跑不出结论而放行）；没有复跑结果时退回原始 unexpected 计数。
 */
export function blockingReds(rep) {
  if (isVoided(rep)) return { count: null, voided: true, confirmed: 0, unresolved: 0 }
  const rc = rep?.recheck
  if (rc) {
    const confirmed = rc.confirmed?.length ?? 0
    const unresolved = rc.unresolved?.length ?? 0
    return { count: confirmed + unresolved, voided: false, confirmed, unresolved }
  }
  const unexpected = rep?.stats?.unexpected ?? 0
  return { count: unexpected, voided: false, confirmed: unexpected, unresolved: 0 }
}

/** flake 记账 = 重试后通过的用例 + 复跑转绿的负载抖动文件 */
export function flakeTotal(rep) {
  return (rep?.stats?.flaky ?? 0) + (rep?.recheck?.loadFlakes?.length ?? 0)
}

/**
 * 本轮有没有发生过重跑（Playwright 自己重试后过的 flaky，或被拉去独占复跑的红文件）。
 *
 * 效率只在**没有重跑**时判，因为效率 = Σ通过时长 / 墙钟，而失败的 attempt 消耗墙钟却不进分子：
 * 一条负载抖动就够把效率压低一截。实测三轮正好排出这条因果 ——
 * 零红的 B 轮 3.04、两个红文件重跑的 D 轮 2.73、同样两个红 + flaky 4 的 E 轮 2.34，
 * 而 floor=0.7×N=2.8 是照 B 那一轮定的 ⇒ 照原样判，D/E 都会报「并行在空转」。
 * 那两条红已经由独占复跑判成负载抖动（口径来自用户：抖动算 flaky，不为此降并行度、不吹大超时），
 * 所以这里改的是**判据的适用条件**，不是阈值大小：抖动照样进 flakeTotal 记账，
 * 只是不再拿它当「并行没起作用」的证据。零红轮仍然按 0.7×N 严判。
 */
export function hasRetries(rep) {
  return (rep?.stats?.flaky ?? 0) > 0 || (rep?.recheck?.redFiles?.length ?? 0) > 0
}

/**
 * 墙钟硬判的最低并行度。全量单槽 ≈35min、两槽 ≈18min 都是**合法**跑法
 * （`--slots=1` 用于同桶顺序污染复现，`--slots=2` 是自证命令，无权重时 `autoSlots` 也退回 1），
 * 拿 4 slot 预算去硬判它们就是把并行度误读成产品退化。
 */
export const WALL_HARD_MIN_SLOTS = 4

/**
 * 退化判据的完整形状。`hard=true` 参与退出码；`hard=false` 只进结论账本
 * （趋势告警：单价与并行效率受争用/负载影响，单轮不足以判产品退化；
 * 墙钟在 slot 数不足时同样只是目标提示，见 `WALL_HARD_MIN_SLOTS`）。
 * @param {number} [slots=1] 本轮实际并行度（N），效率下限与墙钟硬判门槛都按它算
 */
export function gateBreaches(rep, slots = 1) {
  if (isVoided(rep)) return []
  const out = []
  if (rep.wallMs > THRESHOLDS.wallMs) {
    const wallHard = slots >= WALL_HARD_MIN_SLOTS
    out.push({ key: 'wall', hard: wallHard,
      message: `墙钟 ${(rep.wallMs / 60000).toFixed(1)}min > ${THRESHOLDS.wallMs / 60000}min`
        + `（目标闸门兼挂死探测；≥4 slot 硬判${wallHard ? '' : `，本轮 ${slots} slot 只告警`}）` })
  }
  if (rep.perSpecMs > THRESHOLDS.perSpecMs) {
    out.push({ key: 'perSpec', hard: false,
      message: `单价 ${(rep.perSpecMs / 1000).toFixed(2)}s/例 > ${THRESHOLDS.perSpecMs / 1000}s/例` })
  }
  if (rep.specs > THRESHOLDS.specs) {
    out.push({ key: 'specs', hard: true,
      message: `用例数 ${rep.specs} > ${THRESHOLDS.specs}` })
  }
  const flakes = flakeTotal(rep)
  if (flakes > THRESHOLDS.flakes) {
    out.push({ key: 'flakes', hard: true,
      message: `flake ${flakes} > ${THRESHOLDS.flakes}` })
  }
  const floor = THRESHOLDS.efficiencyFloorFactor * slots
  // 效率字段缺失 = 这轮不是并行产物（旧的串行 results.json），缺字段不等于违规
  if (rep.efficiency != null && !hasRetries(rep) && rep.efficiency < floor) {
    out.push({ key: 'efficiency', hard: false,
      message: `效率 ${rep.efficiency.toFixed(2)} < ${floor.toFixed(1)}（0.7×${slots} slot）—— 并行在空转，查拖尾或争用` })
  }
  const red = blockingReds(rep)
  if (red.count > 0) {
    out.push({ key: 'red', hard: true,
      message: `真红 ${red.confirmed}${red.unresolved ? ` + 悬而未决 ${red.unresolved}` : ''}（负载抖动已判级不计入）` })
  }
  return out
}

/** 兼容既有调用：只要人话消息。 */
export function evaluateGates(rep, slots) {
  return gateBreaches(rep, slots).map((b) => b.message)
}
