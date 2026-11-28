import type { SpcCapabilityResponse, SpcImrResponse } from '../../../../types'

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
  rowCategories: readonly number[],
  violationReasons: ReadonlyMap<string, string>,
  formatValue: (value: number) => string,
): string {
  const kind = params.seriesName?.startsWith('MR') ? 'MR' : 'I'
  const rawValue = params.value ?? params.data?.value
  const rowIndex = Array.isArray(rawValue) && rawValue[0] != null ? Number(rawValue[0]) : Number.NaN
  const rowNumber = Number.isInteger(rowIndex) && rowIndex >= 0 ? rowCategories[rowIndex] : undefined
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
    mean: formatDetailValue(point.mean),
    std: formatDetailValue(point.std),
    cp: formatDetailValue(point.cp),
    cpk: formatDetailValue(point.cpk),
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
    value: formatDetailValue(violation.value),
    reason: formatViolationReason(violation.reason),
  }))
}
