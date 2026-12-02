/**
 * 序列分布图 Y 轴范围（单 lane 一条），从 SerialChart.buildOption 里抽出成纯函数：
 * 判据是「入参点集 + 两对限值 → 一对边界」，无 DOM 无网络，故由 T2（vitest）
 * 跑全组合，e2e 只留「轴真的按这个口径渲染」的接线证明。
 *
 * 两条不变量（改本文件前先读）：
 *  1. 结果 ⊇ 全部 anchor==0 的点值 —— 正常点永不被裁。数据自适应那半保证下界，
 *     限值入框只做并集扩张，所以两条来源不会互相削减。
 *  2. 两对限值（RDL 原限 + 当前档位范围限）只要双值齐备就入框，且**各自**外侧留
 *     限宽 10% 余量 —— LSL/USL 与 `${rangeType}下限/上限` 同时可见，都不被钉在轴边上。
 *     RDL 档的 `range_lower/upper` 数值上等于 RDL，两对一起并与只并一对等价；但
 *     **本函数不决定有没有范围线**：RDL 档后端不画「范围限」组，线由 `marks` 决定 ——
 *     别用「有 range 字段」当有范围线。
 *
 * B2 需求 5（2026-12-02）取消了旧的 RDL/CL 门控：旧理由「S 档的窗可达数据带宽的数十倍，
 * 框进来等于交出一张空图」成立的前提是「只要 RDL 可见」，而现在的需求是两对线都要可见；
 * 空图风险由「数据自适应那半仍在并集里」兜住，不靠把范围窗排除在轴外。σ 级参考线
 * （3σ/4σ/6σ marks）不属于这两对：它们超出视野时仍由 SerialChart.clampMarkLine 贴边
 * 钳制并加 ↑/↓，轴不为它们扩张。
 *
 * anchor 语义仍由后端 `_anchor()` 按 `spec±10%` 打（见 serial_distribution.py），
 * 前端只负责把 anchor=2/3 的点贴边绘制。注意本函数**不再**保证「结果 ⊂ 后端
 * y_min/y_max」：2026-09-13 那版数据自适应靠这条性质成立，而不变量 2 要求轴
 * 反过来盖住两对限值窗，两者只能留其一（留 2，见 2026-10-17 需求；2026-12-02 扩到两对）。
 */

/** 后端点格式 [serial, value|null, is_fail, anchor]；无 bin 列的文件退化为 [serial, value] */
export type SerialPoint = (number | string | null)[]

export interface SerialOutlierInfo {
  has_outliers?: boolean
  lower_bound?: number | null
  upper_bound?: number | null
}

export interface SerialYBoundsInput {
  /** 本 lane 的原始点集（未经 anchor 过滤） */
  points: SerialPoint[]
  /** 后端 y_min/y_max：本 lane 无可绘制点时的兜底边界（无规格限时为 null → 交给 ECharts 自动缩放） */
  fallback: [number, number]
  /** RDL 原限（后端 `lower_limit/upper_limit`，标题 Limit 徽标同源）。可缺侧 */
  originalLower?: number | null
  originalUpper?: number | null
  /** 当前档位范围限（后端 `range_lower/range_upper`）；CL 单边/无 custom 时为 null */
  rangeLower?: number | null
  rangeUpper?: number | null
  /** 档位标签（RDL / DR / CL / S3 / S4 / S6）：**仅作诊断与测试标注**，不参与任何限值门控 */
  rangeType?: string
  outlierInfo?: SerialOutlierInfo | null
  outlierHandling?: 'clip' | 'exclude' | 'off'
}

/** 数据带自身的外沿余量，比例取 anchor==0 值跨度 */
export const DATA_PAD = 0.08
/** 限值外侧余量，比例取**各对限值窗自身**宽度（两对各算各的）。直方图同轴实测 17.2%，
 *  但序列图的 Y 只有它 1/3 量级的像素高度，照搬会把数据带吃掉三分之一，故收紧到 10%
 *  （两对限值的线仍明确离边）。 */
export const LIMIT_PAD = 0.10

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/** anchor==0 值的 min/max ± DATA_PAD；单值/全等退化用 |v|·5%；无有效值回退后端范围 */
function dataAdaptiveRange(input: SerialYBoundsInput): [number, number] {
  let mn = Infinity
  let mx = -Infinity
  for (const p of input.points) {
    if ((p[3] ?? 0) !== 0) continue // 超界点锚到轴边，不参与范围（否则极值炸开）
    const v = p[1]
    if (!isFiniteNumber(v)) continue
    if (v < mn) mn = v
    if (v > mx) mx = v
  }
  if (mn === Infinity) return [input.fallback[0], input.fallback[1]]
  if (mx > mn) {
    const pad = (mx - mn) * DATA_PAD
    return [mn - pad, mx + pad]
  }
  const dlt = Math.max(Math.abs(mx) * 0.05, 1e-9)
  return [mn - dlt, mx + dlt]
}

/** 一对限值的外框：双值且非零宽才成立，各加限宽 10% 余量；否则 null（忽略该对） */
function paddedLimitWindow(
  lo: number | null | undefined,
  hi: number | null | undefined,
): [number, number] | null {
  if (!isFiniteNumber(lo) || !isFiniteNumber(hi) || hi <= lo) return null
  const m = (hi - lo) * LIMIT_PAD
  return [lo - m, hi + m]
}

/** 把两对限值（RDL 原限 + 当前档位范围限）都并进范围；两对都缺时原样返回 */
function frameByLimits(
  range: [number, number],
  input: SerialYBoundsInput,
): [number, number] {
  const windows = [
    paddedLimitWindow(input.originalLower, input.originalUpper),
    paddedLimitWindow(input.rangeLower, input.rangeUpper),
  ].filter((w): w is [number, number] => w !== null)
  if (!windows.length) return range
  const lo = Math.min(...windows.map((w) => w[0]))
  const hi = Math.max(...windows.map((w) => w[1]))
  const [dLo, dHi] = range
  return [
    isFiniteNumber(dLo) ? Math.min(dLo, lo) : lo,
    isFiniteNumber(dHi) ? Math.max(dHi, hi) : hi,
  ]
}

/** 异常值处理档：沿用 IQR 栅栏 ±10% 的有意的裁剪口径，不做数据自适应、也不并入限值窗 */
function iqrFenceRange(input: SerialYBoundsInput): [number, number] | null {
  if (!input.outlierHandling || input.outlierHandling === 'off') return null
  const info = input.outlierInfo
  if (!info?.has_outliers) return null
  const lo = info.lower_bound
  const hi = info.upper_bound
  if (!isFiniteNumber(lo) || !isFiniteNumber(hi) || hi <= lo) return null
  const pad = (hi - lo) * 0.1
  return [lo - pad, hi + pad]
}

/**
 * 单 lane 的 Y 轴边界。优先级：IQR 裁剪档 > （数据自适应 ∪ 两对限值窗）。
 * 边界可能带 null（后端无规格限且本 lane 无可绘制点），此时 ECharts 自动缩放。
 */
export function resolveSerialYBounds(input: SerialYBoundsInput): [number, number] {
  return iqrFenceRange(input) ?? frameByLimits(dataAdaptiveRange(input), input)
}

/* ————————————— 纵向抖动（齿轮开关，默认关）————————————— */

/**
 * 抖动幅度占该 lane 可见 Y 跨度的比例。
 *
 * 取 3% 的理由（拿 EN_F 那组量化数据验算过）：值被量化到 0.01 V 时 8876 个点压成
 * 7 条横线，可见跨度 0.0696 → 抖动 ±0.0021，连 symbol 半径（点径 4 ≈ ±0.0006）
 * 一共 0.0054，仍小于相邻电平间距 0.01 的一半 ⇒ 层内摊开、层间不粘连。
 *
 * 不做成「按数据量化步长自适应」：那要求先排序取最小非零间隔，而真实日志里混着
 * 浮点噪声时最小间隔会退化到 1e-9，开关一开等于没开，比固定比例更难解释。
 */
export const JITTER_SPAN_RATIO = 0.03

/** 轴位置 → 确定性伪随机 [-1,1]（同一颗 die 永远抖到同一处：重绘/缩放/切参数不跳点） */
function jitterUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}

/** 字符串序列号没有数值轴下标，按字符码折成同一个意义上的 seed */
function jitterSeed(x: number | string): number {
  if (typeof x === 'number') return x
  let h = 0
  for (let i = 0; i < x.length; i++) h = (h * 31 + x.charCodeAt(i)) | 0
  return Math.abs(h)
}

/**
 * 该点要抖多少（数据单位）。只有 anchor==0 的正常点参与：
 * anchor=1 不绘制、anchor=2/3 本就该贴在轴边上，抖开会让「超出显示范围」读成
 * 一个具体刻度。抖动量 |≤ span×3%| 恒小于数据自适应那侧的 8% padding，
 * 所以抖完仍落在本 lane 可见范围内，不会被裁掉。
 */
export function jitterForPoint(
  axisValue: number | string,
  anchor: number,
  value: unknown,
  span: number,
  enabled: boolean,
): number {
  if (!enabled || anchor !== 0) return 0
  if (!isFiniteNumber(value) || !(span > 0)) return 0
  return jitterUnit(jitterSeed(axisValue)) * span * JITTER_SPAN_RATIO
}
