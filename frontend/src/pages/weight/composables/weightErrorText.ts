import type { AxiosError } from 'axios'

export const MAX_TEXT_BYTES = 20 * 1024 * 1024
export const MAX_XLSX_BYTES = 50 * 1024 * 1024

export interface ErrorPayload {
  code?: string
  message?: string | null
  detail?: any
  fields?: Record<string, unknown>
  line?: number
  name?: string
  declared?: number
  actual?: number
  token?: string
  which?: string
  limit?: number
}

export function describeSourceError(code: string, fields: Record<string, any> = {}): string {
  switch (code) {
    case 'no_declaration': return '文件里没有找到 double 权重声明'
    case 'weight_length_mismatch':
      return `第 ${fields.line} 行 ${fields.name}：声明长度 ${fields.declared}，实际数值 ${fields.actual}`
    case 'weight_bad_number':
      return `第 ${fields.line} 行有无法解析的数值「${fields.token}」`
    case 'weight_too_large':
      return `文件超出可处理范围（${fields.which ?? ''} 上限 ${fields.limit ?? ''}）`
    case 'weight_workspace_too_large':
      return `超出可处理范围（${fields.which ?? ''} 上限 ${fields.limit ?? ''}）`
    case 'weight_unsupported_file': return '无法识别的文件格式（支持 Trim Table / datalog / 权重表）'
    case 'weight_datalog_no_header': return 'datalog 缺少 [Data] 表头（Serial_No / Dut_No）'
    case 'weight_no_trim_groups': return 'datalog 表头里没有发现 Trim 组'
    case 'weight_bad_encoding': return '文件编码无法识别（仅支持 UTF-8 / GBK）'
    case 'weight_missing_values': return '存在缺失值，无法直接导出 Trim Table'
    case 'param_required': return '参数不完整，请重试'
    default: return code
  }
}

function fieldsOf(d: ErrorPayload): Record<string, any> {
  return {
    ...(d.fields && typeof d.fields === 'object' ? d.fields : {}),
    ...(d.detail && typeof d.detail === 'object' ? d.detail : {}),
    ...d,
  }
}

export function describeWeightError(e: unknown): string {
  const err = e as AxiosError<ErrorPayload>
  const d = err?.response?.data
  if (d && typeof d === 'object') {
    if (d.code) return describeSourceError(d.code, fieldsOf(d))
    if (typeof d.message === 'string' && d.message) return d.message
  }
  return err?.message ?? '权重文件处理失败'
}

export async function extractErrorPayload(e: unknown): Promise<ErrorPayload | null> {
  const err = e as { response?: { data?: unknown } }
  const data = err?.response?.data
  if (data instanceof Blob) {
    try { return JSON.parse(await data.text()) } catch { return null }
  }
  return data && typeof data === 'object' ? (data as ErrorPayload) : null
}

export async function describeExportError(e: unknown): Promise<string> {
  const payload = await extractErrorPayload(e)
  if (payload?.code) return describeSourceError(payload.code, fieldsOf(payload))
  return '导出失败，请稍后重试'
}
