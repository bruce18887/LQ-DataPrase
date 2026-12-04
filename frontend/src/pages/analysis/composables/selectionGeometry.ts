/**
 * 框选选区的纯几何/payload 函数（T2 承载，无 DOM 无网络）。
 * 图表 glue（convertFromPixel/grid 矩形/zrender 事件）在 useChartBrushSelect.ts。
 */

import { toRequestExclusions, type ExclusionRule } from '../exclusionRules'

export interface PxRect { x0: number; y0: number; x1: number; y1: number }
/** x = 轴下标（category 映射后）；y = 绘制值（含 jitter/锚定，D5 WYSIWYG）；site = 原生站点值 */
export interface DataPoint { x: number; y: number; serial: number | string; site?: number | string }

/** 点级芯片身份：真实数据同一 serial 跨多 Site（(site, serial) 才唯一） */
export interface ChipRef { site?: number | string; serial: number | string }

export type ChartSelection =
  | { kind: 'value_range'; lo: number | null; hi: number | null }
  | { kind: 'serials'; serials: (number | string)[]; serial_col?: string }
  | { kind: 'chips'; chips: ChipRef[]; serial_col?: string; site_col?: string }

/** chips 去重键：site 缺省用 'u'；number/string 严格区分（与前端同源类型口径一致）。 */
export function chipKey(c: ChipRef): string {
  const s = c.site === undefined ? 'u' : `${typeof c.site}:${String(c.site)}`
  return `${s}\u0000${typeof c.serial}:${String(c.serial)}`
}

export function normalizeRect(a: { x: number; y: number }, b: { x: number; y: number }): PxRect {
  return {
    x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y),
  }
}

export function intersectRects(a: PxRect, b: PxRect): PxRect | null {
  const x0 = Math.max(a.x0, b.x0)
  const y0 = Math.max(a.y0, b.y0)
  const x1 = Math.min(a.x1, b.x1)
  const y1 = Math.min(a.y1, b.y1)
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null
}

export function normalizeRange(a: number, b: number): [number, number] {
  return a <= b ? [a, b] : [b, a]
}

export function pickChips(
  points: DataPoint[], xRange: [number, number], yRange: [number, number],
): ChipRef[] {
  const out: ChipRef[] = []
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    if (p.x >= xRange[0] && p.x <= xRange[1] && p.y >= yRange[0] && p.y <= yRange[1]) {
      out.push(p.site === undefined ? { serial: p.serial } : { site: p.site, serial: p.serial })
    }
  }
  return out
}

export function mergeChips(groups: ChipRef[][]): ChipRef[] {
  const seen = new Set<string>()
  const out: ChipRef[] = []
  for (const g of groups) {
    for (const c of g) {
      const k = chipKey(c)
      if (!seen.has(k)) { seen.add(k); out.push(c) }
    }
  }
  return out
}

export function mergeSerials(groups: (number | string)[][]): (number | string)[] {
  const seen = new Set<number | string>()
  const out: (number | string)[] = []
  for (const g of groups) {
    for (const s of g) {
      if (!seen.has(s)) { seen.add(s); out.push(s) }
    }
  }
  return out
}

/** D6：框选触达 underflow/overflow 兜底柱中心 → 该侧无界（null）。 */
export function valueRangeWithOverflow(
  lo: number, hi: number, binCenters: number[],
): { lo: number | null; hi: number | null } {
  let L: number | null = lo
  let H: number | null = hi
  if (binCenters.length >= 2) {
    if (lo <= binCenters[0]) L = null
    if (hi >= binCenters[binCenters.length - 1]) H = null
  }
  return { lo: L, hi: H }
}

/**
 * 首次加载成功后把 value_range 选区固化，优先级：
 *  ① chips —— 响应顶层 `selection_chips`（+ `selection_serial_col/site_col`）：
 *     点级 (site, serial) 身份，跨参数重查不会再带上同 serial 的其它 Site；
 *  ② serials —— 兼容旧响应 / 无 Site 列文件（`selection_serials`）；
 *  ③ 都缺席 → 原样返回 sel（面板冻结在原参数原结果）。
 * 字段缺席 / 空数组 / 非数组 / 非 value_range 一律不固化。
 */
export function fixateSelection(sel: ChartSelection, respData: any): ChartSelection {
  if (sel.kind !== 'value_range') return sel
  const chips = respData?.selection_chips
  if (Array.isArray(chips) && chips.length > 0) {
    return {
      kind: 'chips',
      chips,
      serial_col: respData.selection_serial_col,
      site_col: respData.selection_site_col,
    }
  }
  const serials = respData?.selection_serials
  if (Array.isArray(serials) && serials.length > 0) {
    return { kind: 'serials', serials, serial_col: respData.selection_serial_col }
  }
  return sel
}

/** 仅用于标题展示：6 位有效数字，消除 convertFromPixel 浮点噪声（不改请求体数值）。 */
function fmtBound(v: number): string {
  return String(Number(v.toPrecision(6)))
}

export function subsetPanelTitle(param: string, sel: ChartSelection, n: number | null): string {
  const base = n != null ? `${param} 子集 · n=${n}` : `${param} 子集`
  if (sel.kind === 'value_range') {
    const lo = sel.lo != null ? fmtBound(sel.lo) : '-∞'
    const hi = sel.hi != null ? fmtBound(sel.hi) : '+∞'
    return `${base} · [${lo}, ${hi}]`
  }
  if (sel.kind === 'chips') return `${base} · ${sel.chips.length} 颗芯片`
  return `${base} · ${sel.serials.length} 颗序列`
}

export interface SubsetRequestCtx {
  fileId: number
  ignoreNoLimit: boolean
  ignoreNoTestValue: boolean
  dataOnlyBin1: boolean
  onlyFailTestItem: boolean
  onlyLowCpk: boolean
  /** 低 CPK 判定口径：true=剔除异常值后的 CPK（异常值处理=裁剪） */
  cpkFiltered: boolean
  iqrMultiplier: number
  chartConfig: string[]
  /** 请求级排除规则（与主图同口径）：子集面板不得绕过当前排除 */
  exclusions?: ExclusionRule[]
}

/** 子集请求体：强制 DR 分箱（D1）、custom 限置空、KDE 跟随图表配置（与 useHistogram 同口径）。 */
export function buildSubsetRequest(ctx: SubsetRequestCtx, param: string, selection: ChartSelection) {
  const showKde = ctx.chartConfig.includes('kde')
  return {
    file_id: ctx.fileId,
    params: [param],
    ignore_no_limit: ctx.ignoreNoLimit,
    range_type: 'DR' as const,
    custom_low: null,
    custom_high: null,
    iqr_multiplier: ctx.iqrMultiplier,
    ignore_no_test_value: ctx.ignoreNoTestValue,
    data_only_bin1: ctx.dataOnlyBin1,
    only_fail_test_item: ctx.onlyFailTestItem,
    only_low_cpk: ctx.onlyLowCpk,
    cpk_filtered: ctx.cpkFiltered,
    include_kde: showKde,
    kde_variant: showKde ? (ctx.chartConfig.includes('kde_full') ? 'all' : 'filtered') : null,
    exclusions: toRequestExclusions(ctx.exclusions ?? []),
    selection,
  }
}