import { describe, it, expect } from 'vitest'

import { resolveKdeCurve } from '../../src/pages/analysis/composables/histogramKde'

const RAW = [[1, 1], [2, 2]]
const FILTERED = [[3, 3], [4, 4]]

function result(over: Record<string, any> = {}) {
  return {
    kde_curve: null,
    filtered_kde_curve: null,
    kde_variant: 'filtered',
    ...over,
  }
}

describe('resolveKdeCurve — 按响应口径选条，而不是按当前开关', () => {
  it('开关要 all、响应也是 all → 返回全量曲线', () => {
    const r = result({ kde_variant: 'all', kde_curve: RAW })
    expect(resolveKdeCurve(r, true)).toEqual(RAW)
  })

  it('开关要 filtered、响应也是 filtered → 返回剔除曲线', () => {
    const r = result({ filtered_kde_curve: FILTERED })
    expect(resolveKdeCurve(r, false)).toEqual(FILTERED)
  })

  it('filtered 请求在没有异常值时回退全量曲线（后端只算了全量那条）', () => {
    const r = result({ kde_variant: 'filtered', kde_curve: RAW })
    expect(resolveKdeCurve(r, false)).toEqual(RAW)
  })

  it('开关刚切到 all、响应还是 filtered → null（等新响应，不放错口径曲线）', () => {
    const r = result({ kde_variant: 'filtered', filtered_kde_curve: FILTERED })
    expect(resolveKdeCurve(r, true)).toBeNull()
  })

  it('开关刚切到 filtered、响应还是 all → null（此前会继续画含异常值那条）', () => {
    const r = result({ kde_variant: 'all', kde_curve: RAW })
    expect(resolveKdeCurve(r, false)).toBeNull()
  })

  it('旧响应没有 kde_variant（导出/历史口径）→ 仍按开关 + filtered 回退选取', () => {
    expect(resolveKdeCurve(result({ kde_variant: null, kde_curve: RAW }), true)).toEqual(RAW)
    expect(resolveKdeCurve(result({
      kde_variant: null, kde_curve: RAW, filtered_kde_curve: FILTERED,
    }), false)).toEqual(FILTERED)
    expect(resolveKdeCurve(result({ kde_variant: null, kde_curve: RAW }), false)).toEqual(RAW)
  })

  it('曲线缺失或点数不足 → null', () => {
    expect(resolveKdeCurve(result({ kde_variant: 'all' }), true)).toBeNull()
    expect(resolveKdeCurve(result({ kde_variant: 'all', kde_curve: [[1, 1]] }), true)).toBeNull()
    expect(resolveKdeCurve(null, true)).toBeNull()
  })
})
