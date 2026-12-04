/**
 * CPK 统计卡的取值口径（纯函数，T2 承载）。
 *
 * CPK 卡跟随「异常值处理」开关：不处理 = 全量 CPK（默认），裁剪 = 剔除 IQR
 * 异常值后的 CPK（`filtered_cpk`；CL 双卡用 `filtered_custom_cpk`）。后端
 * 「仅显示低CPK项」按同一旗标（`cpk_filtered`）判定，所以卡片与列表永远同口径。
 *
 * CL 双卡必须整对同口径：只有 filtered RDL 与 filtered Custom 都存在时才切到
 * 裁剪对；缺一个就整对回退全量，避免同排两张卡一半裁剪一半全量。
 */

export interface CpkCard {
  label: string
  value: string
  color?: string
}

export interface CpkCardSource {
  cpk?: number | null
  cpk_level?: string | null
  cpk_color?: string | null
  custom_cpk?: number | null
  custom_cpk_level?: string | null
  custom_cpk_color?: string | null
  filtered_cpk?: number | null
  filtered_cpk_level?: string | null
  filtered_cpk_color?: string | null
  filtered_custom_cpk?: number | null
  filtered_custom_cpk_level?: string | null
  filtered_custom_cpk_color?: string | null
}

function colorOf(clrs: Record<string, string>, name?: string | null) {
  return name ? (clrs[name] ?? undefined) : undefined
}

export function buildCpkCards(
  r: CpkCardSource,
  rangeType: string,
  useFiltered: boolean,
  clrs: Record<string, string>,
): CpkCard[] {
  // 只有 CL 且确实填了自定义限（custom_cpk 非空）时才要求 filtered custom；
  // CL 但上下限为空时后端不产 custom_cpk，按普通单卡跟随开关即可。
  const needsFilteredCustom = rangeType === 'CL' && r.custom_cpk != null
  const useFilteredPair =
    useFiltered && r.filtered_cpk != null
    && (!needsFilteredCustom || r.filtered_custom_cpk != null)
  const rdlCpk = useFilteredPair ? r.filtered_cpk : r.cpk
  const rdlLevel = useFilteredPair ? r.filtered_cpk_level : r.cpk_level
  const rdlColor = useFilteredPair ? r.filtered_cpk_color : r.cpk_color
  const customCpk = rangeType === 'CL' && useFilteredPair
    ? r.filtered_custom_cpk
    : r.custom_cpk
  const customLevel = rangeType === 'CL' && useFilteredPair
    ? r.filtered_custom_cpk_level
    : r.custom_cpk_level
  const customColor = rangeType === 'CL' && useFilteredPair
    ? r.filtered_custom_cpk_color
    : r.custom_cpk_color

  // CL 模式后端用自定义限重算 CPK：与 RDL CPK 不同时并排显示修改前后两张卡
  const showCustomCpk =
    rangeType === 'CL' && customCpk != null && rdlCpk != null && customCpk !== rdlCpk
  if (showCustomCpk) {
    return [
      {
        label: 'CPK(RDL)',
        value: `${rdlCpk!.toFixed(4)} (${rdlLevel})`,
        color: colorOf(clrs, rdlColor),
      },
      {
        label: 'CPK(Custom)',
        value: `${customCpk!.toFixed(4)} (${customLevel})`,
        color: colorOf(clrs, customColor),
      },
    ]
  }
  return [{
    label: 'CPK',
    value: rdlCpk != null ? `${rdlCpk.toFixed(4)} (${rdlLevel})` : '-',
    color: colorOf(clrs, rdlColor),
  }]
}
