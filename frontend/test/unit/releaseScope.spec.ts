import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FEATURES } from '../../../docs/intro/.vitepress/theme/features'
import { COVERAGE } from '../../../docs/intro/.vitepress/theme/coverage'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCOPE = path.resolve(HERE, '../../../docs/reference/release-1.0-scope.md')

describe('1.0 范围台账', () => {
  const text = readFileSync(SCOPE, 'utf-8')

  it('介绍书不再有 dev 功能卡（原开发中能力全部纳入 1.0）', () => {
    const devIds = Object.values(FEATURES).flat()
      .filter((f) => f.dev === true)
      .map((f) => f.id)
    expect(devIds, `还有 dev 功能卡：${devIds.join(', ')}`).toEqual([])
  })

  it('COVERAGE 的每个指南章节都被台账覆盖', () => {
    const missing = Object.keys(COVERAGE).filter((p) => !text.includes(p))
    expect(missing, `台账漏了章节：${missing.join(', ')}`).toEqual([])
  })
})
