import { describe, expect, it } from 'vitest'
import { fileDisplayName } from '../../src/utils/fileName'

describe('fileDisplayName', () => {
  it('display_name 非空时用显示名', () => {
    expect(fileDisplayName({ filename: 'a.csv', display_name: '  我的文件  ' })).toBe('我的文件')
  })
  it('display_name 空/缺省回退 filename', () => {
    expect(fileDisplayName({ filename: 'a.csv', display_name: '' })).toBe('a.csv')
    expect(fileDisplayName({ filename: 'a.csv' })).toBe('a.csv')
  })
})
