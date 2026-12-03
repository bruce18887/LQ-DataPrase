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
  it('display_name 为 null 回退 filename', () => {
    expect(fileDisplayName({ filename: 'a.csv', display_name: null })).toBe('a.csv')
  })
  it('display_name 纯空白回退 filename', () => {
    expect(fileDisplayName({ filename: 'a.csv', display_name: ' \t\n ' })).toBe('a.csv')
  })
})
