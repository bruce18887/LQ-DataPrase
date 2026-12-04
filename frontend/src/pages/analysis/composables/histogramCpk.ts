/**
 * CPK 统计卡的取值口径（纯函数，T2 承载）。
 *
 * CPK 卡与低 CPK 列表刻意恒优先 `filtered_cpk`（剔除 IQR 异常值后的能力口径，
 * 见 filters.py `_display_cpk` 与 tests_chart_config.py）。但「异常值处理=不处理」
 * 时同排 Mean/STD 是全量值——两套口径并排容易读成算错。范围表给裁剪行加
 * ` (cut)`，CPK 卡同样在「显示 filtered 值、但同排未切裁剪」时加后缀，文案同词。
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
  // CL 模式后端用自定义限重算 CPK：与 RDL CPK 不同时并排显示修改前后两张卡
  const showCustomCpk =
    rangeType === 'CL' && r.custom_cpk != null && r.cpk != null && r.custom_cpk !== r.cpk
  if (showCustomCpk) {
    return [
      {
        label: 'CPK(RDL)',
        value: `${r.cpk!.toFixed(4)} (${r.cpk_level})`,
        color: colorOf(clrs, r.cpk_color),
      },
      {
        label: 'CPK(Custom)',
        value: `${r.custom_cpk!.toFixed(4)} (${r.custom_cpk_level})`,
        color: colorOf(clrs, r.custom_cpk_color),
      },
    ]
  }
  if (r.filtered_cpk != null) {
    const cut = useFiltered ? '' : ' (cut)'
    return [{
      label: 'CPK',
      value: `${r.filtered_cpk.toFixed(4)} (${r.filtered_cpk_level ?? 'filtered'})${cut}`,
      color: colorOf(clrs, r.filtered_cpk_color ?? r.cpk_color),
    }]
  }
  return [{
    label: 'CPK',
    value: r.cpk != null ? `${r.cpk.toFixed(4)} (${r.cpk_level})` : '-',
    color: colorOf(clrs, r.cpk_color),
  }]
}
