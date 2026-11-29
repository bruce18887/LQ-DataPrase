import { describe, expect, it } from 'vitest'
import type { SpcCapabilityResponse } from '../../src/types'
import {
  capabilityDetailRows,
  capabilitySummary,
  capabilityTooltipHtml,
  formatDetailValue,
  formatSpcMetric,
  formatViolationReason,
  imrDetailRows,
  imrSummary,
} from '../../src/pages/analysis/components/spc/spcPresentation'
import { capabilityFixture, downsampledImrFixture, imrFixture, stableImrFixture } from './spcTestUtils'

function summaryFixture(cpkValues: Array<number | null>): SpcCapabilityResponse {
  const base = capabilityFixture()
  return {
    ...base,
    points: cpkValues.map((cpk, bucketIndex) => ({
      ...base.points[1],
      bucket_index: bucketIndex,
      is_tail: false,
      below_threshold: cpk !== null && cpk < base.meta.cpk_b,
      cpk,
    })),
  }
}

describe('SPC 数值展示统一 4 位小数', () => {
  it('有限数值固定 4 位小数，null/非有限值显示破折号', () => {
    expect(formatSpcMetric(0)).toBe('0.0000')
    expect(formatSpcMetric(9)).toBe('9.0000')
    expect(formatSpcMetric(-0.9075299999999998)).toBe('-0.9075')
    expect(formatSpcMetric(0.5488180581110634)).toBe('0.5488')
    expect(formatSpcMetric(null)).toBe('—')
    expect(formatSpcMetric(undefined)).toBe('—')
    expect(formatSpcMetric(Number.NaN)).toBe('—')
    expect(formatSpcMetric(Number.POSITIVE_INFINITY)).toBe('—')
  })

  it('明细行只对指标列套 4 位小数，计数与 Serial 保持原样', () => {
    const rows = capabilityDetailRows(capabilityFixture())
    expect(rows[0]).toMatchObject({
      total_n: '20', valid_n: '1', mean: '—', std: '—', cp: '—', cpk: '—', level: 'N/A',
    })
    expect(rows[1]).toMatchObject({
      mean: '9.0000', std: '0.5000', cp: '0.6667', cpk: '0.0000', level: 'D级 (不足)',
    })
  })

  it('I-MR 明细数值同样固定 4 位小数', () => {
    expect(imrDetailRows(imrFixture())).toEqual([
      { kind: 'I', row_number: 3, serial: 'S003', value: '10.0000', reason: '高于 UCL' },
      { kind: 'I', row_number: 18, serial: 'S018', value: '-8.0000', reason: '低于 LCL' },
      { kind: 'MR', row_number: 3, serial: 'S003', value: '10.0000', reason: '高于 UCL' },
      { kind: 'MR', row_number: 4, serial: 'S004', value: '10.0000', reason: '高于 UCL' },
      { kind: 'MR', row_number: 18, serial: 'S018', value: '8.0000', reason: '高于 UCL' },
      { kind: 'MR', row_number: 19, serial: 'S019', value: '8.0000', reason: '高于 UCL' },
    ])
    expect(imrDetailRows(stableImrFixture())).toEqual([])
    expect(formatDetailValue(null)).toBe('—')
    expect(formatDetailValue(undefined)).toBe('—')
    expect(formatDetailValue(Number.NaN)).toBe('—')
    expect(formatDetailValue(0)).toBe('0')
  })

  it('能力 tooltip 输出 4 位小数与等级，null 指标为破折号', () => {
    const [first, second] = capabilityFixture().points
    const firstHtml = capabilityTooltipHtml(first)
    expect(firstHtml).toContain('行范围: 1–20')
    expect(firstHtml).toContain('Serial 范围: 0–—')
    expect(firstHtml).toContain('总数: 20')
    expect(firstHtml).toContain('有效数: 1')
    expect(firstHtml).toContain('Mean: —')
    expect(firstHtml).toContain('STD: —')
    expect(firstHtml).toContain('Cp: —')
    expect(firstHtml).toContain('Cpk: —')
    const secondHtml = capabilityTooltipHtml(second)
    expect(secondHtml).toContain('行范围: 21–26')
    expect(secondHtml).toContain('Serial 范围: S021–S026')
    expect(secondHtml).toContain('Mean: 9.0000')
    expect(secondHtml).toContain('STD: 0.5000')
    expect(secondHtml).toContain('Cp: 0.6667')
    expect(secondHtml).toContain('Cpk: 0.0000')
    expect(secondHtml).toContain('等级: D级 (不足)')
  })
})

describe('SPC 摘要统计', () => {
  it('能力摘要给出去 null 后的最低/中位 Cpk、低阈值桶数与尾组数', () => {
    const summary = capabilitySummary(capabilityFixture())!
    expect(summary).toMatchObject({
      param: 'P', lsl: 9, usl: 11, bucketCount: 2, validValues: 7,
      cpkMin: 0, cpkMedian: 0, belowCount: 1, tailCount: 1,
    })
  })

  it('中位数对奇偶长度都正确，空点集返回 null 指标', () => {
    expect(capabilitySummary(summaryFixture([0.5, 1.5, 2.5]))).toMatchObject({ cpkMin: 0.5, cpkMedian: 1.5 })
    expect(capabilitySummary(summaryFixture([1.5, 0.5]))).toMatchObject({ cpkMin: 0.5, cpkMedian: 1 })
    expect(capabilitySummary(summaryFixture([null]))).toMatchObject({ cpkMin: null, cpkMedian: null, belowCount: 0 })
    expect(capabilitySummary(null)).toBeNull()
  })

  it('I-MR 摘要按 I/MR 分别计数，并透出降采样信息', () => {
    expect(imrSummary(imrFixture())).toEqual({
      iViolations: 2, mrViolations: 4, downsampled: false, totalPoints: 20, returnedPoints: 20,
    })
    expect(imrSummary(downsampledImrFixture())).toEqual({
      iViolations: 0, mrViolations: 1, downsampled: true, totalPoints: 100, returnedPoints: 20,
    })
    expect(imrSummary(null)).toBeNull()
  })

  it('违规方向机器码与中文都映射为中文展示', () => {
    expect(formatViolationReason('above_ucl')).toBe('高于 UCL')
    expect(formatViolationReason('below_lcl')).toBe('低于 LCL')
    expect(formatViolationReason('高于 UCL')).toBe('高于 UCL')
  })
})
