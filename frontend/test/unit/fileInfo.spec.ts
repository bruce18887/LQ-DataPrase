import { describe, expect, it } from 'vitest'
import { buildFileInfoPayload } from '../../src/pages/data/composables/fileInfo'

describe('buildFileInfoPayload', () => {
  it('trim 并大写阶段，空串保留用于清除', () => {
    expect(buildFileInfoPayload({ displayName: ' 名 ', productCode: ' pc ', stage: 'qa9' }))
      .toEqual({ display_name: '名', product_code: 'pc', stage_override: 'QA9' })
    expect(buildFileInfoPayload({ displayName: '', productCode: '', stage: '' }))
      .toEqual({ display_name: '', product_code: '', stage_override: '' })
  })

  // 空串是「清除手动覆盖」的载荷（后端 validate_* 也只 strip，不会替你补默认值），
  // 所以纯空白必须收敛成空串、且三个键一个都不能省 —— 省键等于保留旧值。
  it('纯空白收敛成空串，三个键都不省略', () => {
    expect(buildFileInfoPayload({ displayName: '  ', productCode: '\t', stage: ' \n ' }))
      .toEqual({ display_name: '', product_code: '', stage_override: '' })
    expect(Object.keys(buildFileInfoPayload({ displayName: '', productCode: '', stage: '' })))
      .toEqual(['display_name', 'product_code', 'stage_override'])
  })
})
