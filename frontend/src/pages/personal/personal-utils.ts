/**
 * 个人中心面板的纯逻辑（T2 判据见 `test/unit/personalPanels.spec.ts`）。
 *
 * 体积格式化**不在这里**：仓库已有 `utils/format.ts::formatSize`（判据在
 * `format.spec.ts`），面板直接复用，不造第二份实现。
 */
import type { ActivityRow } from '../../api/personal'

export interface ActivityDayGroup {
  /** 后端给的本地日期 `YYYY-MM-DD`，原样作日期头 */
  day: string
  rows: ActivityRow[]
}

/** created_at 排成可比较数：null / 解析失败按 0 处理（排在有时刻的行之后）。 */
function timeOf(row: ActivityRow): number {
  if (!row.created_at) return 0
  const t = Date.parse(row.created_at)
  return Number.isNaN(t) ? 0 : t
}

/**
 * 活动行按日期分组。
 *
 * 两条次序口径（都由 T2 钉住）：
 * - **日期头的顺序取输入中首次出现的顺序**，不在这里 re-sort 日期字符串 ——
 *   后端是 `day DESC`，前端再排一次只会让「谁决定顺序」出现第二处，且字符串排序
 *   在未来出现其它日期形态时会静默改版式。
 * - **日内后到先**：按 `created_at` 倒序。真实载荷本来就是 `created_at DESC`
 *   （后端同一排序键），所以对正常响应这次排序是幂等的；它承重的是「活动行被别处
 *   拼进来」或后端排序键变化时，界面仍按时间倒序读。`created_at` 缺失的行排在
 *   有时刻的行之后，并保持输入相对次序（`Array.prototype.sort` 在本仓 Node 上稳定）。
 */
export function groupActivityByDay(rows: readonly ActivityRow[]): ActivityDayGroup[] {
  const order: string[] = []
  const buckets = new Map<string, ActivityRow[]>()
  for (const row of rows) {
    let bucket = buckets.get(row.day)
    if (!bucket) {
      bucket = []
      buckets.set(row.day, bucket)
      order.push(row.day)
    }
    bucket.push(row)
  }
  return order.map((day) => ({
    day,
    rows: [...buckets.get(day)!].sort((a, b) => timeOf(b) - timeOf(a)),
  }))
}

/**
 * 已用占配额的比例（整数百分比）。
 *
 * - 配额为 `null`（或调用方传了部分态里的 `undefined`）⇒ `null`：界面据此显示
 *   「未设上限」，而不是画一根 0% 的进度条 —— 那会被读成「有上限且用得很少」。
 * - `quota <= 0` ⇒ 100：后端软上限是 `used >= quota`，quota=0 时任何占用都被拒；
 *   这里若按除法算会得到 Infinity/NaN，进度条会画出畸形。
 * - 结果夹在 0–100：超额时进度条只表示「满了」，具体差额由文案给。
 */
export function usagePercent(
  total: number,
  quota: number | null | undefined,
): number | null {
  if (quota === null || quota === undefined || !Number.isFinite(quota)) return null
  if (quota <= 0) return 100
  if (!Number.isFinite(total) || total <= 0) return 0
  return Math.min(100, Math.round((total / quota) * 100))
}

/** 配额编辑器的两个单位（1 GB = 1024 MB，与后端字节口径同源）。 */
export const QUOTA_UNIT_BYTES = { MB: 1024 * 1024, GB: 1024 * 1024 * 1024 } as const
export type QuotaUnit = keyof typeof QUOTA_UNIT_BYTES

/**
 * 手动切换 MB ↔ GB 时的数值换算（保留 2 位小数）。
 *
 * 正数被舍成 0 时返回 `null`：5 MB → GB 会变成 `0.00`，照常落盘就是静默把配额
 * 归零（后端 `used >= quota` 恒真 ⇒ 该用户全部写入 413）。调用方据此拒绝切换、
 * 保留原单位，而不是让换算结果进输入框。
 */
export function convertQuotaUnit(value: number, next: QuotaUnit): number | null {
  const ratio = next === 'MB' ? 1024 : 1 / 1024
  const converted = Number((value * ratio).toFixed(2))
  if (converted === 0 && value > 0) return null
  return converted
}

/**
 * 编辑器输入 → 字节。留空/非数/非有限值给 `null`（= 不设上限）；数字（含 0）
 * 按单位换算 —— 0 的拒绝权在保存入口，这里只做换算。
 */
export function quotaBytesFromInput(
  value: number | null | undefined,
  unit: QuotaUnit,
): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.round(value * QUOTA_UNIT_BYTES[unit])
}
