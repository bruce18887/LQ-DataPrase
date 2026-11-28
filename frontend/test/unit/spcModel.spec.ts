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
} from '../../src/pages/analysis/spc/spcModel'
import type {
  SpcCapabilityPoint,
  SpcCapabilityResponse,
  SpcImrResponse,
} from '../../src/types'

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

function imrResponse(extra: Partial<SpcImrResponse> = {}): SpcImrResponse {
  return {
    file_id: 1,
    filename: 'x.csv',
    param: 'P',
    excluded_row_count: 0,
    bin1_only: false,
    points: [
      { row_index: 0, serial: 'S001', value: 10 },
      { row_index: 2, serial: 'S003', value: 10.4, beyond_i_limit: true },
    ],
    moving_ranges: [
      { row_index: 1, value: 0.2 },
      { row_index: 2, value: 0.3, beyond_mr_limit: true },
    ],
    limits: {
      i_cl: 10.1,
      i_ucl: 10.5,
      i_lcl: 9.7,
      mr_bar: 0.25,
      mr_cl: 0.25,
      mr_ucl: 0.5,
      mr_lcl: 0,
      sigma_hat: 0.2,
    },
    violations: [{ kind: 'MR', row_index: 2, reason: 'MR > UCL', value: 0.3 }],
    insufficient_data: false,
    sampling: { total_points: 2, returned_points: 2, downsampled: false },
    ...extra,
  }
}

beforeEach(() => post.mockReset())

describe('SPC request builders', () => {
  it('builds the exact capability request payload', () => {
    expect(buildSpcCapabilityRequest({
      fileId: 7, param: 'P', bucketSize: 100, bin1Only: true, exclusions: [],
    })).toEqual({
      file_id: 7, param: 'P', bucket_size: 100, bin1_only: true, exclusions: [],
    })
  })

  it('builds the exact I-MR request payload without bucket size', () => {
    expect(buildSpcImrRequest({ fileId: 7, param: 'P', bin1Only: false, exclusions: [] }))
      .toEqual({ file_id: 7, param: 'P', bin1_only: false, exclusions: [] })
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
      iCategories: [1, 3],
      iValues: [10, 10.4],
      mrCategories: [2, 3],
      mrValues: [0.2, 0.3],
      limits: response.limits,
      violations: response.violations,
    })
  })

  it('preserves absent I-MR limits', () => {
    expect(imrChartModel(imrResponse({ limits: null, insufficient_data: true })).limits).toBeNull()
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
      fileId: 7, param: 'P', bucketSize: 100, bin1Only: true, exclusions: [],
    })
    const config: AxiosRequestConfig = { timeout: 1234 }
    const result = Promise.resolve({ data: capabilityResponse([]) })
    post.mockReturnValue(result)

    expect(analysisApi.postSpcCapability(payload, config)).toBe(result)
    expect(post).toHaveBeenCalledWith('/analysis/spc/capability/', payload, config)
  })

  it('posts I-MR payloads and forwards Axios config', () => {
    const payload = buildSpcImrRequest({ fileId: 7, param: 'P', bin1Only: false, exclusions: [] })
    const config: AxiosRequestConfig = { timeout: 2345 }
    const result = Promise.resolve({ data: imrResponse() })
    post.mockReturnValue(result)

    expect(analysisApi.postSpcImr(payload, config)).toBe(result)
    expect(post).toHaveBeenCalledWith('/analysis/spc/imr/', payload, config)
  })
})
