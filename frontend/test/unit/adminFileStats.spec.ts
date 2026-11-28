import { describe, expect, it } from 'vitest'

import { sortUsersByUsage, visibleFormatStats } from '../../src/utils/adminFileStats'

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

describe('sortUsersByUsage：总占用降序、null 排最后、同值按用户名', () => {
  const user = (username: string, total: number | null) => ({
    username,
    usage: total === null ? null : { total_bytes: total },
  })

  it('按总占用降序，usage=null 不冒充 0', () => {
    const sorted = sortUsersByUsage([
      user('b', 10),
      user('none', null),
      user('a', 300),
    ])
    expect(sorted.map((u) => u.username)).toEqual(['a', 'b', 'none'])
  })

  it('同值按用户名稳定排序，且不改原数组', () => {
    const input = [user('z', 5), user('a', 5)]
    const sorted = sortUsersByUsage(input)
    expect(sorted.map((u) => u.username)).toEqual(['a', 'z'])
    expect(input.map((u) => u.username)).toEqual(['z', 'a'])
  })
})
