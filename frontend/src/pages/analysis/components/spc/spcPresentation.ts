import type { SpcCapabilityPoint, SpcCapabilityResponse, SpcImrResponse } from '../../../../types'

export interface CapabilitySummary {
  param: string
  lsl: number | null
  usl: number | null
  bucketSize: number
  bucketCount: number
  validValues: number
  cpkThreshold: number
  cpkMin: number | null
  cpkMedian: number | null
  belowCount: number
  tailCount: number
}

export interface ImrSummary {
  iViolations: number
  mrViolations: number
  downsampled: boolean
  totalPoints: number
  returnedPoints: number
}

export function formatSpcMetric(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(4) : '—'
}

function finiteValues(values: ReadonlyArray<number | null | undefined>): number[] {
  return values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
}

function medianOf(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2
}

export function capabilitySummary(response: SpcCapabilityResponse | null): CapabilitySummary | null {
  if (!response) return null
  const cpkValues = finiteValues(response.points.map((point) => point.cpk)).sort((a, b) => a - b)
  return {
    param: response.meta.param,
    lsl: response.meta.lsl,
    usl: response.meta.usl,
    bucketSize: response.meta.bucket_size,
    bucketCount: response.points.length,
    validValues: response.summary.valid_values,
    cpkThreshold: response.meta.cpk_b,
    cpkMin: cpkValues.length > 0 ? cpkValues[0] : null,
    cpkMedian: medianOf(cpkValues),
    belowCount: response.points.filter((point) => point.below_threshold).length,
    tailCount: response.points.filter((point) => point.is_tail).length,
  }
}

export function imrSummary(response: SpcImrResponse | null): ImrSummary | null {
  if (!response) return null
  return {
    iViolations: response.violations.filter((violation) => violation.kind === 'I').length,
    mrViolations: response.violations.filter((violation) => violation.kind === 'MR').length,
    downsampled: response.sampling.downsampled,
    totalPoints: response.sampling.total_points,
    returnedPoints: response.sampling.returned_points,
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]!)
}

export function capabilityTooltipHtml(point: SpcCapabilityPoint): string {
  const rowRange = `${point.row_start + 1}–${point.row_end + 1}`
  const serialRange = `${point.serial_start ?? '—'}–${point.serial_end ?? '—'}`
  return `<strong>第 ${point.bucket_index + 1} 桶</strong><br/>` +
    `行范围: ${rowRange}<br/>` +
    `Serial 范围: ${escapeHtml(serialRange)}<br/>` +
    `总数: ${point.total_n}<br/>` +
    `有效数: ${point.valid_n}<br/>` +
    `Mean: ${formatSpcMetric(point.mean)}<br/>` +
    `STD: ${formatSpcMetric(point.std)}<br/>` +
    `Cp: ${formatSpcMetric(point.cp)}<br/>` +
    `Cpk: ${formatSpcMetric(point.cpk)}<br/>` +
    `等级: ${escapeHtml(point.cpk_level)}`
}

export function formatViolationReason(code: string): string {
  switch (code) {
    case 'above_ucl':
      return '高于 UCL'
    case 'below_lcl':
      return '低于 LCL'
    default:
      return code
  }
}

interface ImrTooltipParams {
  seriesName?: string
  value?: unknown
  data?: { value?: unknown }
}

export function formatImrTooltip(
  params: ImrTooltipParams,
  violationReasons: ReadonlyMap<string, string>,
  formatValue: (value: number) => string,
): string {
  const kind = params.seriesName?.startsWith('MR') ? 'MR' : 'I'
  const rawValue = params.value ?? params.data?.value
  const rowIndex = Array.isArray(rawValue) && rawValue[0] != null ? Number(rawValue[0]) : Number.NaN
  const rowNumber = Number.isInteger(rowIndex) && rowIndex >= 1 ? rowIndex : undefined
  const rawNumericValue = Array.isArray(rawValue) ? rawValue[1] : rawValue
  const numericValue = rawNumericValue == null || rawNumericValue === ''
    ? Number.NaN
    : Number(rawNumericValue)
  const reasonCode = rowNumber == null ? undefined : violationReasons.get(`${kind}:${rowNumber - 1}`)
  const reason = reasonCode == null ? '正常' : formatViolationReason(reasonCode)
  return `<strong>${kind}</strong><br/>` +
    `行号: ${rowNumber ?? '—'}<br/>` +
    `数值: ${Number.isFinite(numericValue) ? formatValue(numericValue) : 'N/A'}<br/>` +
    `越限方向: ${reason}`
}

export function formatDetailValue(value: number | string | null | undefined): string {
  if (value == null) return '—'
  if (typeof value === 'number' && !Number.isFinite(value)) return '—'
  return String(value)
}

export function capabilityDetailRows(response: SpcCapabilityResponse | null) {
  if (!response) return []
  return response.points.map((point) => ({
    bucket_number: point.bucket_index + 1,
    row_range: `${point.row_start + 1}–${point.row_end + 1}`,
    serial_range: `${point.serial_start ?? '—'}–${point.serial_end ?? '—'}`,
    total_n: formatDetailValue(point.total_n),
    valid_n: formatDetailValue(point.valid_n),
    mean: formatSpcMetric(point.mean),
    std: formatSpcMetric(point.std),
    cp: formatSpcMetric(point.cp),
    cpk: formatSpcMetric(point.cpk),
    level: formatDetailValue(point.cpk_level),
    tail: point.is_tail ? '是' : '否',
  }))
}

export function imrDetailRows(response: SpcImrResponse | null) {
  if (!response) return []
  const serialByRow = new Map(response.points.map((point) => [point.row_index, point.serial]))
  return response.violations.map((violation) => ({
    kind: violation.kind,
    row_number: violation.row_index + 1,
    serial: formatDetailValue(violation.serial ?? serialByRow.get(violation.row_index)),
    value: formatSpcMetric(violation.value),
    reason: formatViolationReason(violation.reason),
  }))
}
