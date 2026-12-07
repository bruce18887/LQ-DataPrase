/**
 * 导出工具「快速导出前 X 个 Total Fail 测试项」的选取判据。
 *
 * 纯函数：入参是 `/summary/` 的 `test_item_overview` 行与导出参数列表，
 * 出参是**回填参数选择器**的参数名数组（导出由现有「批量导出 Excel / PPT」单独触发）。
 * 无 DOM / 无网络 / 无 store。
 *
 * 两条口径分开表达（`frontend/test/unit/exportFailTop.spec.ts` 钉住）：
 * - **选谁**：按 `total_fail_count` 降序取前 n；计数并列按原始行序（summary 的行序 = df 列序）；
 * - **按什么顺序导出**：给了 `available`（导出参数列表，即测试数据列序）时按它的下标升序输出，
 *   否则退化为原始行序。排名序只用于「取前 n」，不会漏进输出 —— 否则导出的列按 fail 数跳来跳去。
 */

export interface FailOverviewRow {
  name: string
  total_fail_count?: number | null
}

/**
 * 按 `total_fail_count` 降序取前 n 个，再按测试数据顺序还原。
 * `available` 给出时：只在其中挑选，并按 `available` 的顺序输出（即导出参数列序）。
 */
export function pickTopFailParams(rows: FailOverviewRow[], n: number, available?: string[]): string[] {
  // 与任务口径逐字一致：0 / 负数 / NaN / 非数字串都归一到 0 ⇒ 空选择
  const limit = Math.max(0, Math.floor(Number(n) || 0))
  if (limit === 0 || !rows || rows.length === 0) return []

  const allow = available ? new Set(available) : null
  // 同名行先合并（取最大计数、保留首个行序）：重复名若逐行参赛会占掉部分名额，
  // 输出去重后就不足 limit。df 允许重复列名，summary 的行序即列序。
  const byName = new Map<string, { name: string; count: number; rowIndex: number }>()

  rows.forEach((row, rowIndex) => {
    const name = typeof row?.name === 'string' ? row.name : ''
    if (!name.trim()) return
    // null / 缺字段按 0；`Number()` 也把非法值收成 NaN ⇒ 统一按「无 fail」处理
    const count = Number(row?.total_fail_count ?? 0)
    if (!Number.isFinite(count) || count <= 0) return
    if (allow && !allow.has(name)) return
    const existing = byName.get(name)
    if (!existing || count > existing.count) {
      byName.set(name, { name, count, rowIndex: existing?.rowIndex ?? rowIndex })
    }
  })

  if (byName.size === 0) return []

  // 选谁：计数降序，并列按原始行序
  const picked = [...byName.values()]
    .sort((a, b) => (b.count - a.count) || (a.rowIndex - b.rowIndex))
    .slice(0, limit)

  // 按什么顺序导出：available 的列序（也顺带去重），否则原始行序
  if (available) {
    const pickedNames = new Set(picked.map((item) => item.name))
    const out: string[] = []
    for (const name of available) {
      if (pickedNames.has(name) && !out.includes(name)) out.push(name)
    }
    return out
  }

  const out: string[] = []
  for (const item of picked.sort((a, b) => a.rowIndex - b.rowIndex)) {
    if (!out.includes(item.name)) out.push(item.name)
  }
  return out
}
