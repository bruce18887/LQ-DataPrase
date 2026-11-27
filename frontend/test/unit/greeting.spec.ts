// frontend/test/unit/greeting.spec.ts
import { describe, expect, it } from 'vitest'

import { greetingFor, greetingPeriod } from '../../src/utils/greeting'

const at = (hour: number, minute = 0) => new Date(2026, 10, 28, hour, minute)

describe('greetingPeriod', () => {
  it('五个时段的边界值', () => {
    expect(greetingPeriod(at(4, 59))).toBe('lateNight')
    expect(greetingPeriod(at(5, 0))).toBe('morning')
    expect(greetingPeriod(at(10, 59))).toBe('morning')
    expect(greetingPeriod(at(11, 0))).toBe('noon')
    expect(greetingPeriod(at(12, 59))).toBe('noon')
    expect(greetingPeriod(at(13, 0))).toBe('afternoon')
    expect(greetingPeriod(at(17, 59))).toBe('afternoon')
    expect(greetingPeriod(at(18, 0))).toBe('evening')
    expect(greetingPeriod(at(22, 59))).toBe('evening')
    expect(greetingPeriod(at(23, 0))).toBe('lateNight')
  })
})

describe('greetingFor', () => {
  it('按时段给出对应的称呼', () => {
    expect(greetingFor(at(8)).salutation).toBe('早上好')
    expect(greetingFor(at(12)).salutation).toBe('中午好')
    expect(greetingFor(at(15)).salutation).toBe('下午好')
    expect(greetingFor(at(20)).salutation).toBe('晚上好')
    expect(greetingFor(at(2)).salutation).toBe('夜深了')
  })

  it('同一天同一时段稳定，第二天轮换', () => {
    const first = greetingFor(at(9))
    const again = greetingFor(new Date(2026, 10, 28, 9, 30))
    const nextDay = greetingFor(new Date(2026, 10, 29, 9, 0))

    expect(again.message).toBe(first.message)
    expect(nextDay.message).not.toBe(first.message)
  })

  it('问候语非空且不是占位符', () => {
    for (let hour = 0; hour < 24; hour += 1) {
      const greeting = greetingFor(at(hour))
      expect(greeting.message.trim().length).toBeGreaterThan(0)
      expect(greeting.message).not.toContain('TODO')
    }
  })
})
