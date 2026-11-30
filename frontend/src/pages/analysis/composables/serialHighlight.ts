/**
 * serial 芯片高亮的纯匹配函数（T2 承载，无 DOM 无网络）。
 *
 * 点级身份：真实数据同一 serial 跨多个 Site（(site, serial) 才唯一），
 * 因此 brush 产生的 chips 必须按 (site, serial) 精确匹配——只点亮框内命中的
 * 那颗，不得把同 serial 在其它 Site 的点一起点亮。子集面板的 serials 贡献
 * （value_range 固化路径）仍按 serial 级展开，与旧口径一致。
 *
 * 前端同源类型（高亮值恒取自本图 realSerial/site），故用**严格类型**成员判定
 * （数值 4 不匹配字符串 '4'）；后端 filter_df_by_selection 另按列 dtype 归一，口径不同。
 * 保持 lane 结构（逐 lane 返回）与点对象原样（同一引用，tooltip 需要
 * value/realY/realSerial/isFail/anchor 全字段）。
 */
import { chipKey, type ChipRef } from './selectionGeometry'

export interface HighlightTarget {
  /** 点级身份：框选命中的 (site, serial) */
  chips?: ChipRef[]
  /** serial 级贡献：子集面板固化路径/legacy brush */
  serials?: (number | string)[]
}

/**
 * @param laneGroups 各 lane 的绘制点数组（SerialChart 的 laneGroups，非 displayLanes）
 * @param target     chips 精确匹配 ∪ serials 级展开
 * @returns 与 laneGroups 同形的逐 lane 命中点数组；点对象为入参同一引用
 */
export function pickHighlightPoints<T extends { realSerial: number | string; site?: number | string }>(
  laneGroups: T[][],
  target: HighlightTarget,
): T[][] {
  const chips = target.chips ?? []
  // 带 site 的 chip = 点级精确身份；无 site 的 chip = 只按 serial 匹配（与后端
  // filter_df_by_selection 的 chips 口径一致：缺 Site 列的文件沿用 serial 级）。
  const chipKeys = new Set(chips.filter((c) => c.site !== undefined).map(chipKey))
  const chipSerials = new Set<number | string>(
    chips.filter((c) => c.site === undefined).map((c) => c.serial))
  // Set.has 用 SameValueZero：number 4 与 string '4' 是不同成员 ⇒ 严格不互配。
  const wantedSerials = new Set<number | string>(target.serials ?? [])
  // filter 逐 lane 遍历一次：每个点最多出现一次，引用原样保留。
  return laneGroups.map((lane) => lane.filter((p) => {
    if (wantedSerials.has(p.realSerial) || chipSerials.has(p.realSerial)) return true
    if (p.site === undefined) return false
    return chipKeys.has(chipKey({ site: p.site, serial: p.realSerial }))
  }))
}
