export interface DebouncedEmitter<T> {
  schedule(value: T): void
  flush(force?: boolean): void
  cancel(): void
}

export function createDebouncedEmitter<T>(
  delayMs: number,
  emit: (value: T) => void,
): DebouncedEmitter<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: T | undefined
  let hasPending = false
  let last: T | undefined
  let hasLast = false

  function clearTimer() {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  function flush(force = false) {
    clearTimer()
    if (!hasPending) return
    const value = pending as T
    hasPending = false
    if (!force && hasLast && value === last) return
    last = value
    hasLast = true
    emit(value)
  }

  return {
    schedule(value) {
      pending = value
      hasPending = true
      clearTimer()
      timer = setTimeout(() => flush(), delayMs)
    },
    flush,
    cancel() {
      clearTimer()
      hasPending = false
    },
  }
}
