// frontend/e2e/helpers/nightly-gates.d.mts
// nightly-gates.mjs 的类型面（纯 JS 实现 + 这里的声明，vitest 直接跑、vue-tsc 也能查）。
export interface GateReportStats {
  unexpected?: number
  flaky?: number
  skipped?: number
  expected?: number
}

export interface GateRecheck {
  confirmed: string[]
  loadFlakes: string[]
  unresolved: string[]
  countsBlock: boolean
}

/** 判据需要的产物形状：池的 merged.json，或旧串行 results.json 折算出的等价对象 */
export interface GateReport {
  specs?: number
  wallMs?: number
  perSpecMs?: number
  efficiency?: number
  stats?: GateReportStats
  verdict?: string
  voidInfra?: boolean
  infraSlots?: number[]
  passCount?: number
  recheck?: GateRecheck | null
}

export interface Thresholds {
  wallMs: number
  perSpecMs: number
  specs: number
  flakes: number
  efficiencyFloorFactor: number
}

export declare const THRESHOLDS: Thresholds
/** 墙钟硬判的最低并行度：低于它墙钟只告警（1/2 slot 的全量是合法跑法） */
export declare const WALL_HARD_MIN_SLOTS: number
export declare function isVoided(rep?: GateReport): boolean
export declare function blockingReds(rep?: GateReport): {
  count: number | null
  voided: boolean
  confirmed: number
  unresolved: number
}
export declare function flakeTotal(rep?: GateReport): number
export declare function hasRetries(rep?: GateReport): boolean

/** 一条退化判据：`hard=true` 参与退出码；`hard=false` 只进趋势账本（单轮不足以判产品退化） */
export interface GateBreach {
  key: 'wall' | 'perSpec' | 'specs' | 'flakes' | 'efficiency' | 'red'
  hard: boolean
  message: string
}

/** `wall` 只有 `slots >= WALL_HARD_MIN_SLOTS` 才是 hard；`slots` 缺省为 1（缺省即只告警） */
export declare function gateBreaches(rep: GateReport, slots?: number): GateBreach[]
export declare function evaluateGates(rep: GateReport, slots?: number): string[]
