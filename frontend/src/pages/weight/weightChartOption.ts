/** 权重画图的 option 构建：每个测试项一张图、纯函数、零 DOM，才能落 T2（testing-gates §2）。
 *
 *  v2 工作台（2026-12-15）起，图按**测试项**成图：`buildItemOption` 出两种模式 ——
 *  单组（≤4 条原始线 + 均值，或 >4 条时只画均值 + 下钻叠加）与双组（两组均值 + Δ tooltip）。
 *  `overlayFromKeys` 只负责把「下钻叠加」的 `source_id:seriesIndex` 键还原成系列。
 *
 *  「系列名不是唯一键」是 spec §3.2 的已接受行为：后缀按名称出现次数生成，
 *  所以 `A`×2 加字面 `A_1` 会得到 `['A_1','A_2','A_1']`，字面 `A_Avg` 还会与均值线撞名，
 *  而解析器**不去重也不报错**。⇒ 本模块只按组内下标取色/取线型，绝不按 `series.name` 查表；
 *  `name` 只用于显示（tooltip、图例与明细表）。叠加键用 `source_id:seriesIndex` 而不是名字。
 *
 *  颜色一律由调用方给（传 `useEChartsTheme().colors.value.seriesColors`）：ECharts 不解析
 *  `var(--x)`（lessons R7②），色板真源只有前端那一份（spec §6 第 1 条，Python 侧不存色板）。
 *
 *  线型/宽度与导出侧 `apps/weight/xlsx.py` 逐位对位（那边是 Excel 的
 *  `solid/dash/dot/dashDot`，这边是 ECharts 的 `solid/dashed/dotted/[6,3,1,3]`），
 *  两处各按自己语言的拼写各存一份，页面上看到的线与 xlsx 里那条线是同一套语义。
 */
import type { EChartsOption } from 'echarts'
import { chartFontSize } from '../../theme/typography'
import { groupLabel } from './weightWorkspaceTypes'
import type {
  GroupNames, WeightFlipDto, WeightItemDto,
} from './weightWorkspaceTypes'

/** 组内 4 个槽位用线型区分、同组同基色（spec §6 第 2 条）。按**组内序**取、每组边界重置。 */
export const DASH_BY_WITHIN_GROUP: (string | number[])[] = ['solid', 'dashed', 'dotted', [6, 3, 1, 3]]
/** 均值线用细虚线：它画在最上层，若是粗实线会把贴得很近的原始线整条盖住（用户实测）。 */
export const MEAN_DASH = 'dashed'
export const MEAN_WIDTH = 1.5
export const LINE_WIDTH = 1.25
export const MARKER_SIZE = 4
/** 页面显示上限（2026-10-20 用户点定）：最多 5 位小数；xlsx 导出的均值格式也统一为 5 位（parser.MEAN_DECIMALS=5）。 */
export const PAGE_MAX_DECIMALS = 5

/** 图上数值标签 / tooltip：最多 5 位、去掉尾零；null 留空。 */
export function formatWeightLabel(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return ''
  return String(Number(value.toFixed(PAGE_MAX_DECIMALS)))
}

/** 明细表单元格：按源小数位与 5 位取小；把 `-0.00000` 归一成 `0.00000`。 */
export function formatWeightCell(value: number | null | undefined, decimals: number): string {
  if (value == null || !Number.isFinite(value)) return ''
  const fixed = value.toFixed(Math.min(Math.max(decimals, 0), PAGE_MAX_DECIMALS))
  return /^-0(\.0+)?$/.test(fixed) ? fixed.slice(1) : fixed
}

/** 图例只显示组内序号：5 条长名会把图例挤成两页。 */
export function legendLabel(name: string, groupName: string): string {
  if (name === `${groupName}_Avg`) return '均值'
  if (name === groupName) return '原始'
  if (name.startsWith(`${groupName}_`)) return name.slice(groupName.length + 1)
  return name.length > 16 ? `${name.slice(0, 15)}…` : name
}

/** 组色 = 色板按 0 基下标取；图与表共用同一口径（组 1 → `colors[0]`）。 */
export function groupColor(colors: string[], groupIndex: number): string {
  return colors[groupIndex % colors.length]
}

/** `[code, value]`：code 就是点上标，长度只到该系列自己的长度（绝不补到组最长）。 */
function toPairs(values: (number | null)[]): [number, number | null][] {
  return values.map((v, i) => [i, v] as [number, number | null])
}

interface LineStyle {
  type: string | number[]
  width: number
  color: string
}

interface SeriesExtras {
  symbolSize?: number
  /** 均值线才开：每个点的数值标签（截图口径）。 */
  labels?: boolean
  /** 数值标签色；缺省回退 textColor。 */
  labelColor?: string
}

function lineSeries(
  name: string,
  values: (number | null)[],
  style: LineStyle,
  extra: SeriesExtras = {},
) {
  const base = {
    name,
    type: 'line',
    symbol: 'circle',
    symbolSize: extra.symbolSize ?? MARKER_SIZE,
    showSymbol: true,
    showAllSymbol: true,
    sampling: 'lttb',
    connectNulls: false,
    lineStyle: style,
    // 图例与圆点都按 itemStyle 取色：与线同色，图例里不会冒出色不对的块。
    itemStyle: { color: style.color },
    data: toPairs(values),
  }
  if (!extra.labels) return base
  return {
    ...base,
    label: {
      show: true,
      position: 'top',
      color: extra.labelColor ?? style.color,
      fontSize: chartFontSize.micro,
      formatter: (p: { value?: (number | null)[] }) => formatWeightLabel(p.value?.[1]),
    },
    // 64 点的组标签会互相压住；页面上隐藏重叠标签，Excel 导出侧仍全量写。
    labelLayout: { hideOverlap: true },
  }
}

/** 下钻叠加的系列描述：`key` 就是它在下钻器里的 `source_id:seriesIndex`。 */
export interface OverlaySeries {
  key: string
  name: string
  group: 1 | 2
  values: (number | null)[]
}

export interface ItemBuildOptions {
  mode: 'single' | 'compare'
  showMean: boolean
  showLegend?: boolean
  visibleSlots?: number[]
  showRawLines: boolean
  overlays: OverlaySeries[]
  groupNames: GroupNames
  colors: string[]
  meanColor: string
  textColor: string
  axisLineColor: string
  splitLineColor?: string
  labelColor?: string
  titleText: string
  itemColor?: string
}

function flipMarkLine(flip: WeightFlipDto, color: string) {
  return {
    silent: true,
    symbol: 'none',
    lineStyle: { type: 'dashed', color },
    label: {
      show: true,
      formatter: `flip@${flip.index}`,
      position: 'insideEndTop',
      color,
      fontSize: chartFontSize.micro,
    },
    data: [{ xAxis: flip.index }],
  }
}

function overlaySeries(name: string, values: (number | null)[], color: string, dash: string | number[]) {
  return {
    name,
    type: 'line',
    showSymbol: false,
    connectNulls: false,
    lineStyle: { type: dash, width: 1, color },
    itemStyle: { color },
    data: toPairs(values),
  }
}

export function buildItemOption(item: WeightItemDto, o: ItemBuildOptions): EChartsOption {
  const axisColor = o.axisLineColor
  const series: any[] = []

  if (o.mode === 'single') {
    const baseColor = o.itemColor ?? o.colors[0]
    if (o.showRawLines) {
      item.series
        .map((s, within) => ({ s, within }))
        .filter(({ within }) => o.visibleSlots === undefined || o.visibleSlots.includes(within))
        .forEach(({ s, within }) => {
          series.push(lineSeries(s.name, s.values, {
            type: DASH_BY_WITHIN_GROUP[within % DASH_BY_WITHIN_GROUP.length],
            width: LINE_WIDTH, color: baseColor,
          }))
        })
    }
    if (o.showMean) {
      series.push({
        ...lineSeries(`${item.name}_Avg`, item.combined.mean, {
          type: MEAN_DASH, width: MEAN_WIDTH, color: o.meanColor,
        }, { symbolSize: 0, labels: true, labelColor: o.labelColor ?? o.textColor }),
        ...(item.combined.flip ? { markLine: flipMarkLine(item.combined.flip, o.meanColor) } : {}),
      })
    }
    o.overlays.forEach((ov, i) => series.push(overlaySeries(
      ov.name, ov.values, baseColor, DASH_BY_WITHIN_GROUP[i % DASH_BY_WITHIN_GROUP.length])))
  } else {
    const g1 = groupLabel(o.groupNames, 1)
    const g2 = groupLabel(o.groupNames, 2)
    const scopes = [
      { name: `${g1} 均值`, scope: item.groups['1'], color: o.colors[0] },
      { name: `${g2} 均值`, scope: item.groups['2'], color: o.colors[1 % o.colors.length] },
    ]
    scopes.forEach(({ name, scope, color }) => {
      series.push({
        ...lineSeries(name, scope.mean, { type: 'solid', width: 1.75, color },
          { symbolSize: 3 }),
        ...(scope.flip ? { markLine: flipMarkLine(scope.flip, color) } : {}),
      })
    })
    o.overlays.forEach((ov, i) => {
      series.push(overlaySeries(
        ov.name, ov.values, o.colors[(ov.group - 1) % o.colors.length],
        DASH_BY_WITHIN_GROUP[i % DASH_BY_WITHIN_GROUP.length]))
    })
  }

  const axis = () => ({
    type: 'value' as const,
    axisLine: { lineStyle: { color: axisColor } },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: o.splitLineColor ?? axisColor } },
    axisLabel: { color: o.textColor, fontSize: chartFontSize.micro },
  })
  const showLegend = o.showLegend !== false

  const tooltip = o.mode === 'single'
    ? {
        trigger: 'item' as const,
        formatter: (p: { seriesName?: string; value?: (number | null)[] }) =>
          `${p.seriesName ?? ''}<br/>code ${p.value?.[0] ?? '-'} · ${formatWeightLabel(p.value?.[1])}`,
      }
    : {
        trigger: 'axis' as const,
        formatter: (params: any) => {
          const first = Array.isArray(params) ? params[0] : params
          const code = first?.value?.[0]
          if (code == null) return ''
          const g1 = groupLabel(o.groupNames, 1)
          const g2 = groupLabel(o.groupNames, 2)
          const v1 = item.groups['1'].mean[code]
          const v2 = item.groups['2'].mean[code]
          const delta = v1 != null && v2 != null ? formatWeightLabel(v2 - v1) : '-'
          const lines = [`code ${code}`, `${g1}: ${formatWeightLabel(v1)}`,
            `${g2}: ${formatWeightLabel(v2)}`, `Δ: ${delta}`]
          for (const p of params) {
            if (p.seriesName === `${g1} 均值` || p.seriesName === `${g2} 均值`) continue
            lines.push(`${p.seriesName}: ${formatWeightLabel(p.value?.[1])}`)
          }
          return lines.join('<br/>')
        },
      }

  return {
    backgroundColor: 'transparent',
    animation: false,
    title: { show: false, text: o.titleText, textStyle: { color: o.textColor, fontSize: chartFontSize.dense } },
    legend: {
      show: showLegend,
      bottom: 0,
      type: 'scroll',
      textStyle: { color: o.textColor, fontSize: chartFontSize.micro },
      formatter: o.mode === 'single' ? (name: string) => legendLabel(name, item.name) : undefined,
      itemWidth: 24,
      itemHeight: 10,
    },
    tooltip,
    grid: { left: 8, right: 34, top: 20, bottom: showLegend ? 40 : 16, containLabel: true },
    xAxis: [{ ...axis(), min: 0, max: Math.max(item.width - 1, 0), splitLine: { show: false } }],
    yAxis: [{ ...axis(), scale: true, axisLine: { show: false } }],
    series,
  } as EChartsOption
}

/** 下钻器的键 → 叠加系列：键形如 `${source_id}:${seriesIndex}`（`seriesKey` 生成）。
 *  按 `source_id` **和**下标双重校验 —— 只按下标取会把别的源的同号系列错配进来，
 *  找不到（下标越界或 source_id 不符）就跳过，不猜。 */
export function overlayFromKeys(item: WeightItemDto, keys: string[]): OverlaySeries[] {
  const out: OverlaySeries[] = []
  for (const key of keys) {
    const [sourceId, rawIndex] = key.split(':')
    const idx = Number(rawIndex)
    const s = item.series[idx]
    if (!s || s.source_id !== sourceId) continue
    out.push({ key, name: s.display, group: s.group, values: s.values })
  }
  return out
}
