/**
 * 分析页「排除规则」的纯函数层（2026-11-26 only-item-fail 计划 Task 7）。
 *
 * 规则是**前端模型**，只负责「用户怎么表达排除」与「发给后端时带哪些字段」；
 * 真正的过滤在后端 `apps/analysis/services/data_services/exclusions.py`（同一份规则三种 kind）：
 *
 *  - `serials`：按序列号排除若干行（可带 `serial_col` 指定列）；
 *  - `value_range`：把某测试项落在 `[lo, hi]` 内的值当缺失（`null` = 该侧无界）；
 *  - `limit_fail`：按文件 Min/Max 严格越限排除（side=below/above/any），等于限值的不算 fail。
 *
 * 三条约定，UI 与请求体都依赖它们：
 *  ① `appendExclusionRule` 去重且**不修改原数组**（返回同一引用即表示「无变化」，
 *     调用方据此跳过重算；重复规则会让后端重复过滤、也让 chip 列表出现两条一样的）；
 *  ② `toRequestExclusions` 只留后端认识的字段（UI 侧多余状态不得漏进请求体）；
 *  ③ `exclusionLabel` 是 chip 文案的唯一来源（范围用数学区间写法，缺边界用 ±∞）。
 */

export type LimitFailSide = 'below' | 'above' | 'any'

/** 当前测试项的规格限；null 由调用方表示「尚未加载」。 */
export interface ParamLimits {
  min: number | null
  max: number | null
}

export type ExclusionRule =
  | { kind: 'serials'; serials: (string | number)[]; serial_col?: string }
  | { kind: 'value_range'; param: string; lo: number | null; hi: number | null }
  | { kind: 'limit_fail'; param: string; side: LimitFailSide }

/** 按空白 / 中英文逗号切分序列号输入，去重保序（同输入多次粘贴结果稳定）。 */
export function parseSerialInput(text: string): (string | number)[] {
  const seen = new Set<string>()
  const out: (string | number)[] = []
  for (const token of text.split(/[\s,，]+/).map((s) => s.trim()).filter(Boolean)) {
    if (seen.has(token)) continue
    seen.add(token)
    out.push(token)
  }
  return out
}

/** 空串 = 该侧无界（`null`）；非有限数值 = 非法（`undefined`）。 */
function parseBound(text: string): number | null | undefined {
  const s = text.trim()
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

/** 范围规则构造 + 校验：返回值用 `rule` / `error` 二选一，UI 直接贴到输入框下方。 */
export function createRangeRule(
  param: string, loText: string, hiText: string,
): { rule: ExclusionRule } | { error: string } {
  if (!param.trim()) return { error: '请先选择测试项' }
  const lo = parseBound(loText)
  const hi = parseBound(hiText)
  if (lo === undefined || hi === undefined) return { error: '范围必须是有限数值' }
  if (lo === null && hi === null) return { error: '至少填写一个边界' }
  if (lo !== null && hi !== null && lo > hi) return { error: '下限不能大于上限' }
  return { rule: { kind: 'value_range', param, lo, hi } }
}

/** 快速选择 fail 芯片：只校验参数，限值是否存在由后端按文件元数据权威判定。 */
export function createLimitFailRule(
  param: string, side: LimitFailSide,
): { rule: ExclusionRule } | { error: string } {
  if (!param.trim()) return { error: '请先选择测试项' }
  return { rule: { kind: 'limit_fail', param, side } }
}

/** 判重键：serial 集合排序后比较，等价规则（顺序不同）视为同一条。 */
function ruleKey(rule: ExclusionRule): string {
  if (rule.kind === 'serials') {
    return JSON.stringify({
      kind: rule.kind,
      serial_col: rule.serial_col || '',
      serials: rule.serials.map((s) => `${typeof s}:${s}`).sort(),
    })
  }
  if (rule.kind === 'limit_fail') {
    return JSON.stringify({ kind: rule.kind, param: rule.param, side: rule.side })
  }
  return JSON.stringify({ kind: rule.kind, param: rule.param, lo: rule.lo, hi: rule.hi })
}

/** 追加一条规则；已存在等价规则时**原样返回入参数组**（引用相等 = 无变化）。 */
export function appendExclusionRule(
  rules: ExclusionRule[], rule: ExclusionRule,
): ExclusionRule[] {
  const key = ruleKey(rule)
  if (rules.some((r) => ruleKey(r) === key)) return rules
  return [...rules, rule]
}

/** 按序号删除一条规则（chip 上的删除按钮）。 */
export function removeExclusionAt(rules: ExclusionRule[], index: number): ExclusionRule[] {
  return rules.filter((_, i) => i !== index)
}

/** 请求体映射：深拷贝数组并剔除 UI 侧多余字段，避免请求发送后再被 store 改动。 */
export function toRequestExclusions(rules: ExclusionRule[]): ExclusionRule[] {
  return rules.map((rule) => {
    if (rule.kind === 'serials') {
      return {
        kind: 'serials',
        serials: [...rule.serials],
        ...(rule.serial_col ? { serial_col: rule.serial_col } : {}),
      }
    }
    if (rule.kind === 'limit_fail') {
      return { kind: 'limit_fail', param: rule.param, side: rule.side }
    }
    return { kind: 'value_range', param: rule.param, lo: rule.lo, hi: rule.hi }
  })
}

/** 6 位有效数字：`1.2000000000000002` 这类浮点尾巴不显示在 chip 上。 */
function fmtBound(v: number): string {
  return String(Number(v.toPrecision(6)))
}

/** chip 文案：序列号报条数，范围用区间写法（缺边界用 ∓∞）。 */
export function exclusionLabel(rule: ExclusionRule): string {
  if (rule.kind === 'serials') return `序列号 ${rule.serials.length} 条`
  if (rule.kind === 'limit_fail') {
    if (rule.side === 'below') return `${rule.param} < Min`
    if (rule.side === 'above') return `${rule.param} > Max`
    return `${rule.param} 全部 Fail`
  }
  return `${rule.param} ∈ [${rule.lo === null ? '-∞' : fmtBound(rule.lo)}, ${rule.hi === null ? '+∞' : fmtBound(rule.hi)}]`
}
