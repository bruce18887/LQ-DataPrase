/**
 * 直方图限值线分组 + X 轴并集（B2 需求 5，2026-12-02）。
 *
 * 需求：切范围类型（DR/CL/S3/S4/S6）时，RDL 的 LSL/USL 线**恒在、值不变**，叠加当前
 * 档位的范围线（紫色系区分）；X 轴取「bin ∪ RDL ∪ 范围」并集 + 原有 padding，保证两组
 * 线都不会被静默裁掉。旧实现把这几组线内联在 `HistogramChart.vue` 里，轴只取 bin 两端
 * ——切 S3/DR 后 RDL 线被裁出可视区的回归就是这么来的。
 *
 * 三条硬约束（改这里之前先读）：
 * ① 旧组（规格限 / 自定义限 / 3σ/4σ/6σ）的名称、颜色、线型、标签与顺序必须与旧内联
 *    实现**逐字一致**：`e2e/analysis/custom-limit-cpk.spec.ts` 按 `CL Low/High` 取线，
 *    `outlier-handling.spec.ts` / `legend-color.spec.ts` 按 `LSL`/`USL`/`3σ下限` 取线与
 *    图例色。唯一有意的改动是 CL 组颜色（灰 → 范围紫）。
 * ② 范围组只认「既非 RDL 也非 CL」的档位且端点双值：RDL 的原限就是它自己；CL 的
 *    「自定义限」组本身就是当前档位的范围线（同值再加一组只是字叠字），不再追加
 *    `范围限`；缺一侧时半截线比不画更误导。
 * ③ 范围组恒追加在 σ 组之后（各自独立、后画在上）：S3/S4/S6 与 σ 复选框重合时两线都画，
 *    靠颜色区分。
 *
 * 标签 position 取 `insideEndBottom`：范围线与 σ 线在 S3/S4/S6 档**同值同 x**，σ 标签
 * 在 `insideEndTop`，两条标签若同 position 会完全重叠（字叠字不可读）。
 */
export interface HistogramLimitInput {
  rangeType: string
  chartConfig: string[]
  isDark: boolean
  lowerLimit: number | null
  upperLimit: number | null
  customLow: number | null
  customHigh: number | null
  dataMin: number | null
  dataMax: number | null
  s3Min: number | null
  s3Max: number | null
  s4Min: number | null
  s4Max: number | null
  s6Min: number | null
  s6Max: number | null
}

export interface LimitLineItem {
  xAxis: number
  lineStyle: { color: string; width: number; type: string }
  label: { show: true; formatter: string; position: string }
}

export interface LimitLineGroup {
  name: string
  color: string
  items: LimitLineItem[]
}

export interface RangeEndpoints {
  low: number
  high: number
}

/** 范围线紫色系（light/night 双主题，与序列图 #AB47BC 同族） */
export const RANGE_LINE_COLOR = { light: '#8E24AA', dark: '#CE93D8' } as const

/** NaN / null / undefined 一律不算候选（R4②：后端 NaN→JSON null，别让 NaN 传染整条轴） */
function isFiniteNumber(v: number | null | undefined): v is number {
  return v != null && Number.isFinite(v)
}

function endpointPair(low: number | null, high: number | null): RangeEndpoints | null {
  return isFiniteNumber(low) && isFiniteNumber(high) ? { low, high } : null
}

/**
 * 当前档位的范围端点：RDL / 未知档 → null；任一侧缺失也返回 null。
 * 端点来源与统计卡/范围表同一口径：DR 用数据 min/max（调用方决定 filtered 与否），
 * S3/S4/S6 用后端 sigma*，CL 用用户自定义限。
 *
 * 注意：CL 的端点只喂 X 轴并集（CL 档按用户限值重新分箱，轴必须覆盖它），
 * 不再生成 `范围限` 组——那一档的线由「自定义限」组承担。
 */
export function resolveRangeEndpoints(input: HistogramLimitInput): RangeEndpoints | null {
  switch (input.rangeType) {
    case 'CL':
      return endpointPair(input.customLow, input.customHigh)
    case 'DR':
      return endpointPair(input.dataMin, input.dataMax)
    case 'S3':
      return endpointPair(input.s3Min, input.s3Max)
    case 'S4':
      return endpointPair(input.s4Min, input.s4Max)
    case 'S6':
      return endpointPair(input.s6Min, input.s6Max)
    default:
      return null
  }
}

/**
 * 范围线标签：`${rangeType}下限/上限`。CL 档不走这里——它的线由「自定义限」组
 * （`CL Low/High`）承担。序列图（Task 4）CL 档用 `CL下限/上限`，两图文案有意
 * 不同源，别「顺手对齐」。
 */
function rangeFormatter(rangeType: string, side: 'lower' | 'upper'): string {
  return `${rangeType}${side === 'lower' ? '下限' : '上限'}`
}

function rangeItem(x: number, formatter: string, color: string): LimitLineItem {
  return {
    xAxis: x,
    lineStyle: { color, width: 3, type: 'dashed' },
    label: { show: true, formatter, position: 'insideEndBottom' },
  }
}

/**
 * 直方图 markLine 分组：规格限（红）→ 自定义限（CL，范围紫）→ 3σ/4σ/6σ（受 chartConfig
 * 控制）→ 范围组（RDL/CL 以外的档位追加在最后）。空组不返回（调用方按 items 非空才 push series）。
 */
export function buildHistogramLimitGroups(input: HistogramLimitInput): LimitLineGroup[] {
  const groups: LimitLineGroup[] = []
  // 规格限/自定义限线色：红-绿对在红绿色盲下不可分（deutan ΔE 14.6），改红-紫；
  // LSL/USL=红 语义不变，CL 用范围紫表示「当前档位限值」
  const limitColor = input.isDark ? '#ef5350' : '#C62828'
  const rangeColor = input.isDark ? RANGE_LINE_COLOR.dark : RANGE_LINE_COLOR.light

  if (input.chartConfig.includes('limit') && input.lowerLimit != null && input.upperLimit != null) {
    groups.push({
      name: '规格限', color: limitColor, items: [
        { xAxis: input.lowerLimit, lineStyle: { color: limitColor, width: 3, type: 'dashed' }, label: { show: true, formatter: 'LSL', position: 'end' } },
        { xAxis: input.upperLimit, lineStyle: { color: limitColor, width: 3, type: 'dashed' }, label: { show: true, formatter: 'USL', position: 'end' } },
      ],
    })
  }
  // CL 模式：画出用户自定义规格限线（数据来自后端 result，与 LSL/USL 一致）
  if (input.rangeType === 'CL' && input.customLow != null && input.customHigh != null) {
    groups.push({
      name: '自定义限', color: rangeColor, items: [
        { xAxis: input.customLow, lineStyle: { color: rangeColor, width: 2, type: 'dashed' }, label: { show: true, formatter: 'CL Low', position: 'insideEndTop' } },
        { xAxis: input.customHigh, lineStyle: { color: rangeColor, width: 2, type: 'dashed' }, label: { show: true, formatter: 'CL High', position: 'insideEndTop' } },
      ],
    })
  }
  // σ 标记线与统计卡同一口径：裁剪时用后端 filtered_sigma*（值由调用方取好），否则全量
  // σ 线色：light 原常量；night 提亮——标签跟随线色，深蓝/深青在深底不可读（2026-08-26）
  const s3c = input.isDark ? '#64B5F6' : '#1565C0'
  const s4c = input.isDark ? '#4DD0E1' : '#00838F'
  const s6c = input.isDark ? '#FFB74D' : '#E65100'
  if (input.chartConfig.includes('s3') && input.s3Min != null && input.s3Max != null) {
    groups.push({
      name: '3σ线', color: s3c, items: [
        { xAxis: input.s3Min, lineStyle: { color: s3c, width: 3, type: 'dotted' }, label: { show: true, formatter: '3σ下限', position: 'insideEndTop' } },
        { xAxis: input.s3Max, lineStyle: { color: s3c, width: 3, type: 'dotted' }, label: { show: true, formatter: '3σ上限', position: 'insideEndTop' } },
      ],
    })
  }
  if (input.chartConfig.includes('s4') && input.s4Min != null && input.s4Max != null) {
    groups.push({
      name: '4σ线', color: s4c, items: [
        { xAxis: input.s4Min, lineStyle: { color: s4c, width: 3, type: 'dotted' }, label: { show: true, formatter: '4σ下限', position: 'insideEndTop' } },
        { xAxis: input.s4Max, lineStyle: { color: s4c, width: 3, type: 'dotted' }, label: { show: true, formatter: '4σ上限', position: 'insideEndTop' } },
      ],
    })
  }
  if (input.chartConfig.includes('s6') && input.s6Min != null && input.s6Max != null) {
    groups.push({
      name: '6σ线', color: s6c, items: [
        { xAxis: input.s6Min, lineStyle: { color: s6c, width: 3, type: 'dotted' }, label: { show: true, formatter: '6σ下限', position: 'insideEndTop' } },
        { xAxis: input.s6Max, lineStyle: { color: s6c, width: 3, type: 'dotted' }, label: { show: true, formatter: '6σ上限', position: 'insideEndTop' } },
      ],
    })
  }
  // 范围组：RDL（原限就是它自己）与 CL（「自定义限」组已是当前范围线）都不追加，
  // 端点双值才画；恒在最后（后画在上）
  const range = resolveRangeEndpoints(input)
  if (input.rangeType !== 'RDL' && input.rangeType !== 'CL' && range) {
    groups.push({
      name: '范围限', color: rangeColor, items: [
        rangeItem(range.low, rangeFormatter(input.rangeType, 'lower'), rangeColor),
        rangeItem(range.high, rangeFormatter(input.rangeType, 'upper'), rangeColor),
      ],
    })
  }
  return groups
}

/**
 * X 轴上下界：`binCenters` 首尾 ∪ RDL 上下限 ∪ 范围上下限 的 min/max，再各加减 `pad`
 * （多系列柱组偏移量，见调用方的 getBarGroupPad）。
 *
 * - 空 binCenters → null（调用方在空 bin 时已早退，不给假轴）；
 * - RDL 档且无范围 → 与旧公式 `binCenters[0]-pad / binCenters[last]+pad` 逐字相同
 *   （这就是「RDL 档行为不变」的可执行判据，见 T2 单测）。
 */
export function histogramAxisBounds(
  binCenters: readonly number[],
  pad: number,
  lowerLimit: number | null,
  upperLimit: number | null,
  range: RangeEndpoints | null,
): { min: number; max: number } | null {
  if (!binCenters.length) return null
  const candidates = [
    binCenters[0],
    binCenters[binCenters.length - 1],
    lowerLimit,
    upperLimit,
    range?.low ?? null,
    range?.high ?? null,
  ].filter(isFiniteNumber)
  if (!candidates.length) return null
  return { min: Math.min(...candidates) - pad, max: Math.max(...candidates) + pad }
}
