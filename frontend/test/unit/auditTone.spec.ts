import { describe, expect, it } from 'vitest'

import { AUDIT_EVENT_LABELS, auditDetailEntries, auditEventTone } from '../../src/utils/audit'

describe('auditEventTone：十个事件码都有语义色，未知码回退中性', () => {
  it('覆盖全部事件码', () => {
    for (const code of Object.keys(AUDIT_EVENT_LABELS)) {
      // 断的是「不是中性」而不是「落在允许集合里」：允许集合含 neutral，色调表漏掉一个码时
      // 未知码回退也满足「在集合里」，判据就空转了。这里钉的是「登记过的码都有自己的语义色」，
      // 第二个参数带上 code，红了能直接看出漏的是哪一码。
      expect(auditEventTone(code), code).not.toBe('neutral')
    }
  })

  it('关键码的色调固定', () => {
    expect(auditEventTone('login_success')).toBe('success')
    expect(auditEventTone('login_failure')).toBe('danger')
    expect(auditEventTone('account_locked')).toBe('warn')
    expect(auditEventTone('user_created')).toBe('info')
    expect(auditEventTone('unknown_code')).toBe('neutral')
  })
})

describe('auditDetailEntries：展开行的键值网格', () => {
  it('对象转 key/value，数组与标量可读', () => {
    expect(auditDetailEntries({ role: 'admin', fields: ['a', 'b'], n: 2 })).toEqual([
      { key: 'role', value: 'admin' },
      { key: 'fields', value: 'a/b' },
      { key: 'n', value: '2' },
    ])
  })

  it('非对象与空对象给空数组', () => {
    expect(auditDetailEntries(null)).toEqual([])
    expect(auditDetailEntries([])).toEqual([])
    expect(auditDetailEntries({})).toEqual([])
  })
})
