import { existsSync, readFileSync } from 'node:fs'
import { expect } from 'vitest'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import type { SpcCapabilityResponse, SpcImrResponse } from '../../src/types'
import { formatImrTooltip } from '../../src/pages/analysis/components/spc/spcPresentation'

const ANALYSIS = new URL('../../src/pages/analysis/', import.meta.url)
let moduleSeq = 0

export function source(relative: string): string {
  const url = new URL(relative, ANALYSIS)
  expect(existsSync(url), `${relative} 尚未创建`).toBe(true)
  return readFileSync(url, 'utf8')
}

/** node 档不编译 Vue；只从普通 script 块取纯函数，type-only import 由 TS 转译移除。 */
export async function scriptExports(relative: string): Promise<Record<string, (...args: any[]) => any>> {
  const block = source(relative).match(/<script lang="ts">([\s\S]*?)<\/script>/)
  expect(block, `${relative} 缺少可测试的普通 script 导出块`).not.toBeNull()
  const js = transpileModule(block![1], {
    compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2023 },
  }).outputText
  const encoded = Buffer.from(js).toString('base64')
  return import(`data:text/javascript;base64,${encoded}#${moduleSeq++}`) as Promise<Record<string, (...args: any[]) => any>>
}

export function capabilityFixture(): SpcCapabilityResponse {
  return {
    file_id: 1,
    filename: 'x.csv',
    excluded_row_count: 0,
    meta: {
      param: 'P', lsl: 9, usl: 11, bucket_size: 20,
      cpk_a: 1.67, cpk_b: 1.33, cpk_c: 1, spec_valid: true,
      bin1_only: false, formula_note: '现行总体 σ 口径（ddof=0）',
    },
    points: [
      {
        bucket_index: 0, row_start: 0, row_end: 19,
        serial_start: 0, serial_end: null,
        total_n: 20, valid_n: 1, mean: null, std: null,
        cp: null, cpk: null, cp_level: 'N/A', cpk_level: 'N/A',
        is_tail: false, below_threshold: false,
      },
      {
        bucket_index: 1, row_start: 20, row_end: 25,
        serial_start: 'S021', serial_end: 'S026',
        total_n: 6, valid_n: 6, mean: 9, std: 0.5,
        cp: 2 / 3, cpk: 0, cp_level: 'D级 (不足)', cpk_level: 'D级 (不足)',
        is_tail: true, below_threshold: true,
      },
    ],
    summary: { total_rows: 26, valid_values: 7, bucket_count: 2 },
  }
}

export type RawImrValue = number | null

function finiteImrValue(value: RawImrValue): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function imrViolationReason(value: number, lower: number, upper: number): string | null {
  if (value > upper) return 'above_ucl'
  if (value < lower) return 'below_lcl'
  return null
}

/** 按 compute_imr 的公式从原始行重建响应；null 行同时打断两侧移动极差。 */
export function imrFixture(rawValues: readonly RawImrValue[] = [
  0, 0, 10, 0, 0, 0, 0, 0, 0, 0, null, 0, 0, 0, 0, 0, 0, -8, 0, 0, 0,
]): SpcImrResponse {
  const points = rawValues.flatMap((value, rowIndex) => finiteImrValue(value) ? [{
    row_index: rowIndex,
    serial: `S${String(rowIndex + 1).padStart(3, '0')}`,
    value,
    beyond_i_limit: false,
  }] : [])
  const movingRanges = rawValues.slice(1).flatMap((value, offset) => {
    const previous = rawValues[offset]
    return finiteImrValue(previous) && finiteImrValue(value) ? [{
      row_index: offset + 1,
      value: Math.abs(value - previous),
      beyond_mr_limit: false,
    }] : []
  })
  const insufficientData = points.length < 20 || movingRanges.length === 0
  const violations: SpcImrResponse['violations'] = []
  let limits: SpcImrResponse['limits'] = null

  if (!insufficientData) {
    const mean = points.reduce((sum, point) => sum + point.value, 0) / points.length
    const mrBar = movingRanges.reduce((sum, point) => sum + point.value, 0) / movingRanges.length
    const sigmaHat = mrBar / 1.128
    limits = {
      i_cl: mean,
      i_ucl: mean + 3 * sigmaHat,
      i_lcl: mean - 3 * sigmaHat,
      mr_bar: mrBar,
      mr_cl: mrBar,
      mr_ucl: 3.267 * mrBar,
      mr_lcl: 0,
      sigma_hat: sigmaHat,
    }
    for (const point of points) {
      const reason = imrViolationReason(point.value, limits.i_lcl, limits.i_ucl)
      point.beyond_i_limit = reason !== null
      if (reason) violations.push({ kind: 'I', row_index: point.row_index, reason, value: point.value })
    }
    for (const point of movingRanges) {
      const reason = imrViolationReason(point.value, limits.mr_lcl, limits.mr_ucl)
      point.beyond_mr_limit = reason !== null
      if (reason) violations.push({ kind: 'MR', row_index: point.row_index, reason, value: point.value })
    }
  }

  return {
    file_id: 1, filename: 'x.csv', param: 'P', excluded_row_count: 0, bin1_only: false,
    points,
    moving_ranges: movingRanges,
    limits,
    violations,
    insufficient_data: insufficientData,
    sampling: {
      total_points: points.length,
      returned_points: insufficientData ? 0 : points.length,
      downsampled: false,
    },
  }
}

export function stableImrFixture(): SpcImrResponse {
  return imrFixture([
    10, 10.2, 9.8, 10.1, 9.9, 10.05, 9.95, 10.15, 9.85, 10,
    10.2, 9.8, 10.1, 9.9, 10.05, 9.95, 10.15, 9.85, 10, 10,
  ])
}

export function fakeImrTheme() {
  return {
    colors: { errorColor: '#d00', brandColor: '#00d', backgroundColor: '#fff', seriesColors: ['#111', '#222'] },
    base: {
      legend: { textStyle: { color: '#aaa' } },
      tooltip: { textStyle: { color: '#bbb' } },
      grid: { borderColor: '#ccc' },
      xAxis: { axisLabel: { color: '#ddd' }, nameTextStyle: { color: '#eee' } },
      yAxis: { axisLabel: { color: '#ddd' }, nameTextStyle: { color: '#eee' } },
    },
    fontFamily: 'fake-font',
    micro: 8,
    dense: 10,
    toolbox: ({ name, right, top }: { name: string; right: number; top: number }) => ({
      feature: { saveAsImage: { name } }, right, top,
    }),
    formatAxisValue: (value: number) => `axis(${value})`,
    formatTooltipValue: (value: number) => `metric(${value})`,
    formatImrTooltip,
  }
}

/** test_spc_imr.py 的 MR-only 场景：compute_imr(df, 'P', max_points=20) 精确响应快照。 */
export function downsampledImrFixture(): SpcImrResponse {
  return {
    file_id: 1, filename: 'x.csv', param: 'P', excluded_row_count: 0, bin1_only: false,
    points: [
      { row_index: 0, serial: 'S001', value: -1, beyond_i_limit: false }, { row_index: 5, serial: 'S006', value: 1, beyond_i_limit: false },
      { row_index: 10, serial: 'S011', value: -1, beyond_i_limit: false }, { row_index: 15, serial: 'S016', value: 1, beyond_i_limit: false },
      { row_index: 20, serial: 'S021', value: -1, beyond_i_limit: false }, { row_index: 26, serial: 'S027', value: -1, beyond_i_limit: false },
      { row_index: 31, serial: 'S032', value: 1, beyond_i_limit: false }, { row_index: 36, serial: 'S037', value: -1, beyond_i_limit: false },
      { row_index: 41, serial: 'S042', value: 1, beyond_i_limit: false }, { row_index: 46, serial: 'S047', value: -1, beyond_i_limit: false },
      { row_index: 52, serial: 'S053', value: -1, beyond_i_limit: false }, { row_index: 57, serial: 'S058', value: 1, beyond_i_limit: false },
      { row_index: 62, serial: 'S063', value: -1, beyond_i_limit: false }, { row_index: 67, serial: 'S068', value: 1, beyond_i_limit: false },
      { row_index: 72, serial: 'S073', value: -1, beyond_i_limit: false }, { row_index: 78, serial: 'S079', value: -1, beyond_i_limit: false },
      { row_index: 83, serial: 'S084', value: 1, beyond_i_limit: false }, { row_index: 88, serial: 'S089', value: -1, beyond_i_limit: false },
      { row_index: 93, serial: 'S094', value: 1, beyond_i_limit: false }, { row_index: 99, serial: 'S100', value: 1, beyond_i_limit: false },
    ],
    moving_ranges: [
      { row_index: 1, value: 2, beyond_mr_limit: false }, { row_index: 6, value: 2, beyond_mr_limit: false },
      { row_index: 11, value: 2, beyond_mr_limit: false }, { row_index: 16, value: 2, beyond_mr_limit: false },
      { row_index: 21, value: 2, beyond_mr_limit: false }, { row_index: 26, value: 2, beyond_mr_limit: false },
      { row_index: 31, value: 2, beyond_mr_limit: false }, { row_index: 37, value: 2, beyond_mr_limit: false },
      { row_index: 42, value: 2, beyond_mr_limit: false }, { row_index: 47, value: 2, beyond_mr_limit: false },
      { row_index: 51, value: 7, beyond_mr_limit: true }, { row_index: 52, value: 2.5, beyond_mr_limit: false },
      { row_index: 57, value: 2, beyond_mr_limit: false }, { row_index: 62, value: 2, beyond_mr_limit: false },
      { row_index: 68, value: 2, beyond_mr_limit: false }, { row_index: 73, value: 2, beyond_mr_limit: false },
      { row_index: 78, value: 2, beyond_mr_limit: false }, { row_index: 83, value: 2, beyond_mr_limit: false },
      { row_index: 88, value: 2, beyond_mr_limit: false }, { row_index: 93, value: 2, beyond_mr_limit: false },
      { row_index: 99, value: 2, beyond_mr_limit: false },
    ],
    limits: {
      mr_bar: 2.0606060606060606, i_cl: 0, i_ucl: 5.48033526756931, i_lcl: -5.48033526756931,
      mr_cl: 2.0606060606060606, mr_ucl: 6.731999999999999, mr_lcl: 0, sigma_hat: 1.8267784225231034,
    },
    violations: [{ kind: 'MR', row_index: 51, serial: 'S052', reason: 'above_ucl', value: 7 }],
    insufficient_data: false,
    sampling: { total_points: 100, returned_points: 20, downsampled: true },
  }
}
