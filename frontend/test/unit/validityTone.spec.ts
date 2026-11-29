import { describe, expect, it } from 'vitest'

import { validityTone } from '../../src/pages/admin/validityTone'

/**
 * 有效期紧迫度阈值的唯一判据（spec 2026-11-28 §3.5）。
 *
 * 边界写成参数化表格而不是只测一两个代表值：0/7 与 8/30/31 正是「差一天就
 * 换色」的两条线，漏测任何一侧，阈值被改成 `<` 或把 30 挪成 29 都不会红。
 */
describe('validityTone：≤7 红、≤30 橙、其余默认、null 不表达紧迫度', () => {
  it('null 表示不限（管理员豁免或显式建的不限期账号），不落任何紧迫档', () => {
    expect(validityTone(null)).toBe('none')
  })

  it.each([
    [0, 'danger'],
    [1, 'danger'],
    [7, 'danger'],
    [8, 'warn'],
    [30, 'warn'],
    [31, 'normal'],
    [90, 'normal'],
    [-5, 'danger'],
  ] as const)('%i 天 → %s', (days, tone) => {
    expect(validityTone(days)).toBe(tone)
  })
})
