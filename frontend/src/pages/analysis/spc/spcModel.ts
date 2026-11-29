/** SPC 请求映射与图表数据投影；纯函数，不依赖 Vue、DOM 或网络。 */
import type {
  SpcCapabilityPoint,
  SpcCapabilityRequest,
  SpcCapabilityResponse,
  SpcImrResponse,
} from '../../../types'
import type { ExclusionRule } from '../exclusionRules'

export interface SpcRequestInput {
  fileId: number
  param: string
  bin1Only: boolean
  exclusions: ExclusionRule[]
}

export function buildSpcCapabilityRequest(
  input: SpcRequestInput & { bucketSize: number },
): SpcCapabilityRequest {
  return {
    file_id: input.fileId,
    param: input.param,
    bucket_size: input.bucketSize,
    bin1_only: input.bin1Only,
    exclusions: input.exclusions,
  }
}

export function buildSpcImrRequest(
  input: SpcRequestInput,
): Omit<SpcCapabilityRequest, 'bucket_size'> {
  return {
    file_id: input.fileId,
    param: input.param,
    bin1_only: input.bin1Only,
    exclusions: input.exclusions,
  }
}

export function capabilityChartModel(response: SpcCapabilityResponse) {
  const points = response.points
  return {
    categories: points.map((p) => p.bucket_index + 1),
    cp: points.map((p) => p.cp),
    cpk: points.map((p) => p.cpk),
    threshold: response.meta.cpk_b,
    lowPoints: points.filter((p) => p.below_threshold).map((p) => p.bucket_index + 1),
    tailCategories: points.filter((p) => p.is_tail).map((p) => p.bucket_index + 1),
  }
}

export function imrChartModel(response: SpcImrResponse) {
  return {
    iCategories: response.points.map((p) => p.row_index + 1),
    iValues: response.points.map((p) => p.value),
    mrCategories: response.moving_ranges.map((p) => p.row_index + 1),
    mrValues: response.moving_ranges.map((p) => p.value),
    limits: response.limits,
    violations: response.violations,
  }
}

export function spcParamLimits(
  data: SpcCapabilityResponse | null,
  errorCode: string | null | undefined,
): { min: number | null; max: number | null } | null {
  if (errorCode === 'no_valid_spec') return { min: null, max: null }
  const meta = data?.meta
  return meta ? { min: meta.lsl, max: meta.usl } : null
}

export function pointSummary(point: SpcCapabilityPoint): string {
  return `第 ${point.bucket_index + 1} 桶 · ${point.valid_n}/${point.total_n} 有效 · Cpk ${point.cpk ?? 'N/A'}`
}
