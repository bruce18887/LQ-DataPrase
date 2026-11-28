import type { DedupeInfo } from '../types'

/**
 * 去重读数入参：正常响应是完整五键；旧后端/非 CP 文件可能整体缺省，
 * 故宽收 Partial 并在工具内统一判空，调用方不必各自防御。
 */
export type DedupeInfoLike = Partial<DedupeInfo> | null | undefined

/** 已应用且 `removed` 是有限数才返回它，否则 null（不渲染）。 */
function appliedRemoved(info: DedupeInfoLike): number | null {
  if (!info || info.applied !== true) return null
  const removed = info.removed
  return typeof removed === 'number' && Number.isFinite(removed) ? removed : null
}

/** 晶圆图/散点卡提示：`applied` 且读数完整时给精确文案，否则空串。 */
export function formatDedupeNote(info: DedupeInfoLike): string {
  const removed = appliedRemoved(info)
  const rowsAfter = info?.rows_after
  if (removed == null || typeof rowsAfter !== 'number' || !Number.isFinite(rowsAfter)) {
    return ''
  }
  return `已按坐标去重：${removed} 条重测记录取最新一次（共 ${rowsAfter} die）`
}

/** 仪表板 Yield 旁短提示（良率按 die 口径）：仅 `applied` 时返回文案。 */
export function formatDashboardDedupeNote(info: DedupeInfoLike): string {
  const removed = appliedRemoved(info)
  return removed == null ? '' : `良率按 die 最新一次（去重 -${removed}）`
}

/** 相关性矩阵 meta 行后缀（自带分隔点）：仅 `applied` 时返回文案。 */
export function formatDedupeSuffix(info: DedupeInfoLike): string {
  const removed = appliedRemoved(info)
  return removed == null ? '' : `· 按 die 去重 -${removed}`
}
