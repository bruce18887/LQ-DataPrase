import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDebouncedEmitter } from '../../src/pages/data/composables/searchDebounce'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('createDebouncedEmitter', () => {
  it('连打只在停顿后发最后一发', () => {
    const emit = vi.fn()
    const d = createDebouncedEmitter<string>(500, emit)
    d.schedule('b'); vi.advanceTimersByTime(120)
    d.schedule('bp'); vi.advanceTimersByTime(120)
    d.schedule('bpd')
    expect(emit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(500)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenLastCalledWith('bpd')
  })

  it('两次停顿各发一次', () => {
    const emit = vi.fn()
    const d = createDebouncedEmitter<string>(500, emit)
    d.schedule('a'); vi.advanceTimersByTime(500)
    d.schedule('ab'); vi.advanceTimersByTime(500)
    expect(emit.mock.calls).toEqual([['a'], ['ab']])
  })

  it('flush 立即发待发值，且定时器不再重复发', () => {
    const emit = vi.fn()
    const d = createDebouncedEmitter<string>(500, emit)
    d.schedule('x')
    d.flush()
    expect(emit.mock.calls).toEqual([['x']])
    vi.advanceTimersByTime(1000)
    expect(emit).toHaveBeenCalledTimes(1)
  })

  it('与上次相同的值不再发，force 例外', () => {
    const emit = vi.fn()
    const d = createDebouncedEmitter<string>(500, emit)
    d.schedule('same'); d.flush()
    d.schedule('same'); d.flush()
    expect(emit).toHaveBeenCalledTimes(1)
    d.schedule('same'); d.flush(true)
    expect(emit).toHaveBeenCalledTimes(2)
  })

  it('cancel 丢弃待发值', () => {
    const emit = vi.fn()
    const d = createDebouncedEmitter<string>(500, emit)
    d.schedule('gone')
    d.cancel()
    vi.advanceTimersByTime(1000)
    expect(emit).not.toHaveBeenCalled()
  })
})
