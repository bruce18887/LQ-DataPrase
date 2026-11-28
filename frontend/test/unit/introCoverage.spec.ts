import { describe, expect, it } from 'vitest'
import { FEATURES } from '../../../docs/intro/.vitepress/theme/features'
import { COVERAGE, allFeatureIds, releasedFeatureIds } from '../../../docs/intro/.vitepress/theme/coverage'

describe('介绍书功能覆盖基础设施', () => {
  it('COVERAGE 引用的功能 key 都存在', () => {
    for (const [path, keys] of Object.entries(COVERAGE)) {
      const missing = keys.filter((key) => !(key in FEATURES))
      expect(missing, `${path} 引用了不存在的功能 key`).toEqual([])
    }
  })

  it('FEATURES 中每个功能 key 都至少被 COVERAGE 引用一次', () => {
    const covered = new Set(Object.values(COVERAGE).flat())
    const missing = Object.keys(FEATURES).filter((key) => !covered.has(key))
    expect(missing).toEqual([])
  })

  it('allFeatureIds 返回的功能 ID 无重复', () => {
    const ids = allFeatureIds()
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('dev 功能卡不会进入任何页面的 releasedFeatureIds', () => {
    const released = new Set(Object.keys(COVERAGE).flatMap((path) => releasedFeatureIds(path)))
    const leaked = Object.values(FEATURES)
      .flat()
      .filter((feature) => feature.dev === true)
      .map((feature) => feature.id)
      .filter((id) => released.has(id))
    expect(leaked).toEqual([])
  })
})
