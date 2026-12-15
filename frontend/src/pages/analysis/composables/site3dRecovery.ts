// A restored context belongs to the old canvas. Only the most recent loss can
// trigger a rebuild, and a second loss needs an explicit user action.
export function site3dRecovery(rebuild: () => void) {
  let autoUsed = false
  let detach: (() => void) | undefined

  function cancel() {
    detach?.()
    detach = undefined
  }

  function waitForRestore(canvas: EventTarget) {
    cancel()
    if (autoUsed) return
    const restore = () => {
      cancel()
      autoUsed = true
      rebuild()
    }
    canvas.addEventListener('webglcontextrestored', restore, { once: true })
    const timeout = setTimeout(cancel, 10_000)
    detach = () => {
      clearTimeout(timeout)
      canvas.removeEventListener('webglcontextrestored', restore)
    }
  }

  return { waitForRestore, cancel }
}
