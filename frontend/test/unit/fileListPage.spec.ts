import { describe, expect, it } from 'vitest'

import { normalizeFilesPage } from '../../src/pages/data/composables/fileListPage'

describe('normalizeFilesPage', () => {
  it('数组响应：items 原样、total 取长度', () => {
    expect(normalizeFilesPage([{ id: 1 }, { id: 2 }])).toEqual({
      items: [{ id: 1 }, { id: 2 }], total: 2,
    })
  })

  it('分页响应：items=results、total=count', () => {
    expect(normalizeFilesPage({ count: 42, results: [{ id: 3 }] })).toEqual({
      items: [{ id: 3 }], total: 42,
    })
  })

  it('results 缺失按空数组；count 非数字回退长度', () => {
    expect(normalizeFilesPage({ count: 'x' })).toEqual({ items: [], total: 0 })
    expect(normalizeFilesPage(null)).toEqual({ items: [], total: 0 })
  })
})
