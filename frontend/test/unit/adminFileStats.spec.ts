import { describe, expect, it } from 'vitest'

import { visibleFormatStats } from '../../src/utils/adminFileStats'

describe('visibleFormatStats：只留非零项并按数量降序', () => {
  it('过滤零值并排序', () => {
    expect(visibleFormatStats({ CTA8290D: 0, ETS88: 3, CTA8280F: 5 })).toEqual([
      { format: 'CTA8280F', count: 5 },
      { format: 'ETS88', count: 3 },
    ])
  })

  it('空对象给空数组', () => {
    expect(visibleFormatStats({})).toEqual([])
  })
})
