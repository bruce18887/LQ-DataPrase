import { afterEach, expect, it, vi } from 'vitest'
import { site3dRecovery } from '../../src/pages/analysis/composables/site3dRecovery'

const restore = (el: EventTarget) => el.dispatchEvent(new Event('webglcontextrestored'))
afterEach(() => { vi.useRealTimers() })

it('忽略旧画布，自动恢复只执行一次', () => {
  const rebuild = vi.fn()
  const recovery = site3dRecovery(rebuild)
  const first = new EventTarget()
  const second = new EventTarget()
  recovery.waitForRestore(first)
  recovery.waitForRestore(second)
  restore(first)
  expect(rebuild).not.toHaveBeenCalled()
  restore(second)
  recovery.waitForRestore(second)
  restore(second)
  expect(rebuild).toHaveBeenCalledTimes(1)
})

it('手动重试、卸载或超时后取消等待', () => {
  vi.useFakeTimers()
  const rebuild = vi.fn()
  const recovery = site3dRecovery(rebuild)
  const canvas = new EventTarget()
  recovery.waitForRestore(canvas)
  recovery.cancel()
  restore(canvas)
  recovery.waitForRestore(canvas)
  vi.advanceTimersByTime(10_000)
  restore(canvas)
  expect(rebuild).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
