/**
 * 相关性矩阵密集显示优化：缩放窗口 → 格内数字显隐（2026-12-14）。
 *
 * 背景：矩阵最多 50×50 = 2500 格，固定 480px 卡高下格内数字必然叠字。
 * 方案：两轴各挂一条 inside dataZoom；可见窗口两轴都 ≤ MATRIX_LABEL_MAX
 * 时显示格内数字，否则只看色块 + 悬停 tooltip（数值口径不丢）。
 *
 * 跨阈值时用**局部** setOption 切 label（merge 语义）：useChart 的重建是
 * notMerge 全量替换，走那条路会把用户刚缩放的窗口重置回全图。
 * 窗口状态每次从 chart.getOption() 现读而不是用事件 payload 累积——
 * 主题切换 / keep-alive 恢复都会触发 notMerge 重建并重置缩放，闭包里的
 * 累积值会失真（实测 getOption 保留显式 id 与 start/end 百分比）。
 */

export const MATRIX_LABEL_MAX = 16

export const MATRIX_ZOOM_IDS = { x: 'corr-mx', y: 'corr-my' } as const

/** 可见类目数：窗口百分比 × 总数，至少 1（全缩进去也不至于 0 让数字回不来） */
export function matrixVisibleCount(total: number, start: number, end: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0
  const lo = Math.max(0, Math.min(100, Number.isFinite(start) ? start : 0))
  const hi = Math.max(0, Math.min(100, Number.isFinite(end) ? end : 100))
  const span = Math.max(0, hi - lo)
  return Math.max(1, Math.round((span / 100) * total))
}

/** 任一轴过密都会叠字：两轴可见项都 ≤ 阈值才显示数字 */
export function shouldShowMatrixLabels(visibleX: number, visibleY: number): boolean {
  return visibleX > 0 && visibleY > 0
    && visibleX <= MATRIX_LABEL_MAX && visibleY <= MATRIX_LABEL_MAX
}

interface DataZoomWindow {
  id?: string
  start?: number
  end?: number
}

interface MatrixZoomChart {
  on(event: 'dataZoom', handler: () => void): void
  off(event: 'dataZoom', handler: () => void): void
  setOption(option: unknown): void
  /** EChartsType.getOption 的 ECBasicOption 与本最小接口无公共属性，
   *  取 unknown 再由本模块自行收窄（顺序无关的运行时防御） */
  getOption(): unknown
}

/**
 * 绑定 dataZoom → 格内数字显隐，返回解绑函数。
 * `total` 为本次矩阵参数个数（初始可见性与此一致：两轴都看全图）。
 * 只在跨阈值时 setOption，连续缩放不产生额外渲染。
 */
export function attachMatrixZoomLabelToggle(
  chart: MatrixZoomChart, total: number,
): () => void {
  let shown = shouldShowMatrixLabels(total, total)
  const handler = () => {
    const raw = chart.getOption() as { dataZoom?: DataZoomWindow[] } | null
    const zooms = Array.isArray(raw?.dataZoom) ? raw.dataZoom : []
    const windowOf = (id: string) => zooms.find((z) => z.id === id)
    const xw = windowOf(MATRIX_ZOOM_IDS.x)
    const yw = windowOf(MATRIX_ZOOM_IDS.y)
    const next = shouldShowMatrixLabels(
      matrixVisibleCount(total, xw?.start ?? 0, xw?.end ?? 100),
      matrixVisibleCount(total, yw?.start ?? 0, yw?.end ?? 100),
    )
    if (next !== shown) {
      shown = next
      chart.setOption({ series: [{ label: { show: shown } }] })
    }
  }
  chart.on('dataZoom', handler)
  return () => chart.off('dataZoom', handler)
}
