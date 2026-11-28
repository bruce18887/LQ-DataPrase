/**
 * 格式分布的纯派生（模块级唯一副本，判据在 `test/unit/adminFileStats.spec.ts`）。
 *
 * 口径三条，都是从 `apps/datafiles/views/admin_file_stats_views.py` 的响应形状来的：
 * 1. `by_format` 只含该用户的非零键（后端按 `format_type` 分组），空用户直接是 `{}` ——
 *    所以这里仍过滤一次，防的是「响应里出现 0 值键」被渲染成一颗 `ETS88 0` 的假芯片。
 * 2. 它和 `usage.by_type` 不是同一件事：后者是磁盘根下第一段目录名（single/batch/…），
 *    拿它冒充格式分布是错误口径，必须来自 `/admin/files/stats/`。
 * 3. 降序按数量；等值保持后端给的键序（`Array.prototype.sort` 在 ES2019 起稳定），
 *    不在前端另造第二套格式排序。
 */
export interface FormatStat {
  format: string
  count: number
}

export function visibleFormatStats(byFormat: Record<string, number>): FormatStat[] {
  return Object.entries(byFormat)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([format, count]) => ({ format, count }))
}

export interface UsageSortable {
  username: string
  usage: { total_bytes: number } | null
}

/**
 * 全部用户占用表的次序：总占用降序；usage=null 表示后端拒绝计算（不是 0），
 * 排在所有可计算用户之后；同值按用户名稳定排序，且不改入参数组。
 */
export function sortUsersByUsage<T extends UsageSortable>(users: T[]): T[] {
  return [...users].sort((a, b) => {
    const av = a.usage ? a.usage.total_bytes : -1
    const bv = b.usage ? b.usage.total_bytes : -1
    if (av !== bv) return bv - av
    return a.username.localeCompare(b.username)
  })
}
