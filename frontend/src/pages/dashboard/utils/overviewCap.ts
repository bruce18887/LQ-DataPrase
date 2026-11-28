/**
 * 仪表板逐参数总览的封顶说明（B4 前端落地）。
 *
 * `/summary/` 的 `top_n` 回显本次生效上限；2026-11-27 起缺省不封顶（回显 null），
 * 只有显式传 `top_n` 的调用方才会出现截断。`param_total` 是截断前的参数数。
 * 总览页脚原有的「共 N 项」是**卡头两个复选框过滤后**的行数，跟封顶不是一回事，
 * 所以封顶要单独说一句：1728 列那种文件若不说，用户看到的是「只有 N 个参数」。
 */

export interface OverviewCapInput {
  paramTotal?: number
  itemsCount: number
  topN?: number | null
}

export function overviewCapHint({ paramTotal, itemsCount, topN }: OverviewCapInput): string {
  if (typeof paramTotal !== 'number' || paramTotal <= itemsCount) return ''
  return `参数共 ${paramTotal} 项，总览最多显示 ${topN ?? itemsCount} 项`
}
