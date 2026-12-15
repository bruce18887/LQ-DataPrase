/** Trim Weight 工作台 v2 的 DTO 与纯辅助（spec §3.3）。 */

export interface WeightStatsDto {
  n: number[]
  mean: (number | null)[]
  std: (number | null)[]
  min: (number | null)[]
  max: (number | null)[]
  missing: number[]
}

export interface WeightFlipDto {
  index: number
  kind: 'sign-reset' | 'slope-reversal'
  rising: boolean
  confidence: number
}

export interface WeightScopeDto {
  mean: (number | null)[]
  stats: WeightStatsDto
  flip: WeightFlipDto | null
}

export interface WeightItemSeriesDto {
  name: string
  display: string
  source_id: string
  group: 1 | 2
  values: (number | null)[]
  decimals: number
}

export interface WeightItemDto {
  name: string
  width: number
  unit: string
  flip_hint: number | null
  excluded_chips: string[]
  series: WeightItemSeriesDto[]
  combined: WeightScopeDto
  groups: Record<'1' | '2', WeightScopeDto>
}

export interface WeightSourceErrorDto {
  code: string
  fields?: Record<string, unknown>
}

export interface WeightSourceDto {
  id: string
  name: string
  kind: 'trimtable' | 'datalog' | 'weight_table' | null
  group: 1 | 2
  ok: boolean
  hash: string
  error: WeightSourceErrorDto | null
  series_count: number
  dut_count: number | null
  items: string[]
  filtered_values: number
}

export interface WeightCountersDto {
  items: number
  series: number
  dut: number
  filtered_values: number
  missing_cells: number
}

export interface WeightItemConsistencyDto {
  item_count: number
  inconsistent: boolean
  per_source: { source_id: string; name: string; count: number; missing: string[] }[]
  partial_items: { name: string; in_sources: string[] }[]
}

export interface WeightMissingPatternDto {
  chip: string
  source_id: string
  items: { name: string; codes: number[]; total: number; full: boolean }[]
  missing_cells: number
  full_items: number
  partial_items: number
}

export interface WeightQualityDto {
  item_consistency: WeightItemConsistencyDto
  missing_patterns: WeightMissingPatternDto[]
}

export interface WeightWorkspaceDocDto {
  sources: WeightSourceDto[]
  items: WeightItemDto[]
  code_max: number
  counters: WeightCountersDto
  quality: WeightQualityDto
}

export type GroupNames = { 1: string; 2: string }

export const OVERLAY_LIMIT = 4

export function groupLabel(names: GroupNames, g: 1 | 2): string {
  const v = (names[g] || '').trim()
  return v || `组${g}`
}

export function itemScope(item: WeightItemDto, group: 1 | 2 | 'combined'): WeightScopeDto {
  return group === 'combined' ? item.combined : item.groups[String(group) as '1' | '2']
}

export function itemCodeMax(item: WeightItemDto): number {
  return Math.max(item.width - 1, 0)
}

export function seriesKey(series: WeightItemSeriesDto, index: number): string {
  return `${series.source_id}:${index}`
}

export function isCompareMode(doc: WeightWorkspaceDocDto): boolean {
  const has1 = doc.items.some((it) => it.series.some((s) => s.group === 1))
  const has2 = doc.items.some((it) => it.series.some((s) => s.group === 2))
  return has1 && has2
}

export function maxSeriesCount(doc: WeightWorkspaceDocDto): number {
  return doc.items.reduce((m, it) => Math.max(m, it.series.length), 0)
}

export function assignSourceId(existing: { id: string }[]): string {
  const used = new Set(existing.map((s) => s.id))
  let n = 1
  while (used.has(`s${n}`)) n++
  return `s${n}`
}

export function toggleOverlay(list: string[], key: string, limit = OVERLAY_LIMIT): string[] {
  if (list.includes(key)) return list.filter((k) => k !== key)
  if (list.length >= limit) return list
  return [...list, key]
}

export interface CompareMetrics {
  n1: number
  n2: number
  maxAbsDiff: number
  meanAbsDiff: number
  maxRelDiffPct: number
}

export const COMPARE_DIFF_THRESHOLD_PCT = 0.5

export function compareMetrics(item: WeightItemDto): CompareMetrics | null {
  const n1 = item.series.filter((s) => s.group === 1).length
  const n2 = item.series.filter((s) => s.group === 2).length
  if (!n1 || !n2) return null
  const m1 = item.groups['1'].mean
  const m2 = item.groups['2'].mean
  let maxAbs = 0
  let sumAbs = 0
  let count = 0
  let maxRel = 0
  for (let b = 0; b < item.width; b++) {
    const a = m1[b]
    const c = m2[b]
    if (a == null || c == null) continue
    const ad = Math.abs(c - a)
    sumAbs += ad
    count++
    if (ad > maxAbs) maxAbs = ad
    const scale = Math.max(Math.abs(a), Math.abs(c))
    if (scale > 1e-12) maxRel = Math.max(maxRel, (ad / scale) * 100)
  }
  if (!count) return null
  return { n1, n2, maxAbsDiff: maxAbs, meanAbsDiff: sumAbs / count, maxRelDiffPct: maxRel }
}
