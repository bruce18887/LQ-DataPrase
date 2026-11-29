import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AxiosRequestConfig } from 'axios'

const { post } = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('../../src/api/index', () => ({ default: { post } }))

import { analysisApi } from '../../src/api/analysis'
import {
  buildSpcCapabilityRequest,
  buildSpcImrRequest,
  capabilityChartModel,
  imrChartModel,
  pointSummary,
  spcParamLimits,
} from '../../src/pages/analysis/spc/spcModel'
import type {
  SpcCapabilityPoint,
  SpcCapabilityResponse,
  SpcImrResponse,
} from '../../src/types'
import type { ExclusionRule } from '../../src/pages/analysis/exclusionRules'

const exclusions: ExclusionRule[] = [
  { kind: 'serials', serials: [1, 'S003'], serial_col: 'Serial_No' },
]

function capabilityPoint(extra: Partial<SpcCapabilityPoint> = {}): SpcCapabilityPoint {
  return {
    bucket_index: 0,
    row_start: 1,
    row_end: 100,
    serial_start: 'S001',
    serial_end: 'S100',
    total_n: 100,
    valid_n: 100,
    mean: 10,
    std: 0.5,
    cp: 2,
    cpk: 1.5,
    cp_level: 'A',
    cpk_level: 'A',
    cp_color: 'green',
    cpk_color: 'orange',
    is_tail: false,
    below_threshold: false,
    ...extra,
  }
}

function capabilityResponse(points: SpcCapabilityPoint[]): SpcCapabilityResponse {
  return {
    file_id: 1,
    filename: 'x.csv',
    excluded_row_count: 0,
    meta: {
      param: 'P',
      lsl: 9,
      usl: 11,
      bucket_size: 100,
      cpk_a: 1.67,
      cpk_b: 1.33,
      cpk_c: 1,
      spec_valid: true,
      bin1_only: false,
      formula_note: '现行总体 σ 口径（ddof=0）',
    },
    points,
    summary: { total_rows: 150, valid_values: 150, bucket_count: points.length },
  }
}

// Static snapshot from compute_imr on Serial_No=S001..S020 and
// P=[10, 11] * 9 + [10, 15]. Kept literal so Vitest has no Python/Django dependency.
const imrFixture: SpcImrResponse = {
  file_id: 1,
  filename: 'x.csv',
  param: 'P',
  excluded_row_count: 0,
  bin1_only: false,
  points: [
    { row_index: 0, serial: 'S001', value: 10, beyond_i_limit: false },
    { row_index: 1, serial: 'S002', value: 11, beyond_i_limit: false },
    { row_index: 2, serial: 'S003', value: 10, beyond_i_limit: false },
    { row_index: 3, serial: 'S004', value: 11, beyond_i_limit: false },
    { row_index: 4, serial: 'S005', value: 10, beyond_i_limit: false },
    { row_index: 5, serial: 'S006', value: 11, beyond_i_limit: false },
    { row_index: 6, serial: 'S007', value: 10, beyond_i_limit: false },
    { row_index: 7, serial: 'S008', value: 11, beyond_i_limit: false },
    { row_index: 8, serial: 'S009', value: 10, beyond_i_limit: false },
    { row_index: 9, serial: 'S010', value: 11, beyond_i_limit: false },
    { row_index: 10, serial: 'S011', value: 10, beyond_i_limit: false },
    { row_index: 11, serial: 'S012', value: 11, beyond_i_limit: false },
    { row_index: 12, serial: 'S013', value: 10, beyond_i_limit: false },
    { row_index: 13, serial: 'S014', value: 11, beyond_i_limit: false },
    { row_index: 14, serial: 'S015', value: 10, beyond_i_limit: false },
    { row_index: 15, serial: 'S016', value: 11, beyond_i_limit: false },
    { row_index: 16, serial: 'S017', value: 10, beyond_i_limit: false },
    { row_index: 17, serial: 'S018', value: 11, beyond_i_limit: false },
    { row_index: 18, serial: 'S019', value: 10, beyond_i_limit: false },
    { row_index: 19, serial: 'S020', value: 15, beyond_i_limit: true },
  ],
  moving_ranges: [
    { row_index: 1, value: 1, beyond_mr_limit: false },
    { row_index: 2, value: 1, beyond_mr_limit: false },
    { row_index: 3, value: 1, beyond_mr_limit: false },
    { row_index: 4, value: 1, beyond_mr_limit: false },
    { row_index: 5, value: 1, beyond_mr_limit: false },
    { row_index: 6, value: 1, beyond_mr_limit: false },
    { row_index: 7, value: 1, beyond_mr_limit: false },
    { row_index: 8, value: 1, beyond_mr_limit: false },
    { row_index: 9, value: 1, beyond_mr_limit: false },
    { row_index: 10, value: 1, beyond_mr_limit: false },
    { row_index: 11, value: 1, beyond_mr_limit: false },
    { row_index: 12, value: 1, beyond_mr_limit: false },
    { row_index: 13, value: 1, beyond_mr_limit: false },
    { row_index: 14, value: 1, beyond_mr_limit: false },
    { row_index: 15, value: 1, beyond_mr_limit: false },
    { row_index: 16, value: 1, beyond_mr_limit: false },
    { row_index: 17, value: 1, beyond_mr_limit: false },
    { row_index: 18, value: 1, beyond_mr_limit: false },
    { row_index: 19, value: 5, beyond_mr_limit: true },
  ],
  limits: {
    mr_bar: 1.2105263157894737,
    i_cl: 10.7,
    i_ucl: 13.919484882418812,
    i_lcl: 7.480515117581186,
    mr_cl: 1.2105263157894737,
    mr_ucl: 3.9547894736842104,
    mr_lcl: 0,
    sigma_hat: 1.0731616274729379,
  },
  violations: [
    { kind: 'I', row_index: 19, reason: 'above_ucl', value: 15 },
    { kind: 'MR', row_index: 19, reason: 'above_ucl', value: 5 },
  ],
  insufficient_data: false,
  sampling: { total_points: 20, returned_points: 20, downsampled: false },
}

function imrResponse(extra: Partial<SpcImrResponse> = {}): SpcImrResponse {
  return { ...imrFixture, ...extra }
}

beforeEach(() => post.mockReset())

describe('SPC request builders', () => {
  it('builds the exact capability request payload', () => {
    expect(buildSpcCapabilityRequest({
      fileId: 7, param: 'P', bucketSize: 100, bin1Only: true, exclusions,
    })).toEqual({
      file_id: 7, param: 'P', bucket_size: 100, bin1_only: true,
      exclusions: [{ kind: 'serials', serials: [1, 'S003'], serial_col: 'Serial_No' }],
    })
  })

  it('builds the exact I-MR request payload without bucket size', () => {
    expect(buildSpcImrRequest({ fileId: 7, param: 'P', bin1Only: false, exclusions }))
      .toEqual({
        file_id: 7, param: 'P', bin1_only: false,
        exclusions: [{ kind: 'serials', serials: [1, 'S003'], serial_col: 'Serial_No' }],
      })
  })
})

describe('SPC chart models', () => {
  it('maps capability categories, threshold and flagged points', () => {
    const model = capabilityChartModel(capabilityResponse([
      capabilityPoint(),
      capabilityPoint({
        bucket_index: 1, row_start: 101, row_end: 150, total_n: 50, valid_n: 50,
        cp: 1.8, cpk: 1.2, is_tail: true, below_threshold: true,
      }),
    ]))
    expect(model.categories).toEqual([1, 2])
    expect(model.cp).toEqual([2, 1.8])
    expect(model.cpk).toEqual([1.5, 1.2])
    expect(model.threshold).toBe(1.33)
    expect(model.lowPoints).toEqual([2])
    expect(model.tailCategories).toEqual([2])
  })

  it('does not turn null capability values into zero', () => {
    const model = capabilityChartModel(capabilityResponse([
      capabilityPoint({ cp: null, cpk: null }),
    ]))
    expect(model.cp).toEqual([null])
    expect(model.cpk).toEqual([null])
  })

  it('maps I-MR categories, values, limits and violations', () => {
    const response = imrResponse()
    expect(imrChartModel(response)).toEqual({
      iCategories: Array.from({ length: 20 }, (_, index) => index + 1),
      iValues: [10, 11, 10, 11, 10, 11, 10, 11, 10, 11,
        10, 11, 10, 11, 10, 11, 10, 11, 10, 15],
      mrCategories: Array.from({ length: 19 }, (_, index) => index + 2),
      mrValues: [...Array<number>(18).fill(1), 5],
      limits: response.limits,
      violations: response.violations,
    })
  })

  it('preserves absent I-MR limits', () => {
    expect(imrChartModel(imrResponse({ limits: null, insufficient_data: true })).limits).toBeNull()
  })
})

describe('SPC parameter limits', () => {
  it('无有效规格时返回已加载的空限值，而不是未加载', () => {
    expect(spcParamLimits(null, 'no_valid_spec')).toEqual({ min: null, max: null })
  })

  it('能力响应加载后使用 meta 的双边规格限', () => {
    expect(spcParamLimits(capabilityResponse([]), null)).toEqual({ min: 9, max: 11 })
  })

  it('能力响应尚未加载且无错误时保持未加载', () => {
    expect(spcParamLimits(null, null)).toBeNull()
  })
})

describe('SPC summaries', () => {
  it('formats the bucket summary with a numeric Cpk', () => {
    expect(pointSummary(capabilityPoint({ bucket_index: 1, valid_n: 80 })))
      .toBe('第 2 桶 · 80/100 有效 · Cpk 1.5')
  })

  it('formats a null Cpk as N/A', () => {
    expect(pointSummary(capabilityPoint({ cpk: null })))
      .toBe('第 1 桶 · 100/100 有效 · Cpk N/A')
  })
})

describe('SPC analysis API', () => {
  it('posts capability payloads and forwards Axios config', () => {
    const payload = buildSpcCapabilityRequest({
      fileId: 7, param: 'P', bucketSize: 100, bin1Only: true, exclusions,
    })
    const config: AxiosRequestConfig = { timeout: 1234 }
    const result = Promise.resolve({ data: capabilityResponse([]) })
    post.mockReturnValue(result)

    expect(analysisApi.postSpcCapability(payload, config)).toBe(result)
    expect(post).toHaveBeenCalledWith('/analysis/spc/capability/', payload, config)
  })

  it('posts I-MR payloads and forwards Axios config', () => {
    const payload = buildSpcImrRequest({ fileId: 7, param: 'P', bin1Only: false, exclusions })
    const config: AxiosRequestConfig = { timeout: 2345 }
    const result = Promise.resolve({ data: imrResponse() })
    post.mockReturnValue(result)

    expect(analysisApi.postSpcImr(payload, config)).toBe(result)
    expect(post).toHaveBeenCalledWith('/analysis/spc/imr/', payload, config)
  })
})
