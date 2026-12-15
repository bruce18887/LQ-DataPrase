/** ECharts SSR：离屏渲染 SVG（唯一允许绕过 useChart/initEchartsWhenReady 的例外，spec §7.5）。 */
import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { buildItemOption } from './weightChartOption'
import type { ItemBuildOptions } from './weightChartOption'
import type { GroupNames, WeightWorkspaceDocDto } from './weightWorkspaceTypes'
import { isCompareMode } from './weightWorkspaceTypes'
import type { ReportChartSvg } from './reportBuilder'

export interface SsrTheme {
  colors: string[]
  meanColor: string
  textColor: string
  axisLineColor: string
  splitLineColor?: string
  labelColor?: string
}

export function renderSvg(option: EChartsOption, width: number, height: number): string {
  const chart = echarts.init(null as unknown as HTMLElement, undefined, {
    renderer: 'svg', ssr: true, width, height,
  })
  try {
    chart.setOption(option)
    return chart.renderToSVGString()
  } finally {
    chart.dispose()
  }
}

export function renderReportSvgs(
  doc: WeightWorkspaceDocDto,
  visibleItems: number[],
  groupNames: GroupNames,
  theme: SsrTheme,
): ReportChartSvg[] {
  const mode: 'single' | 'compare' = isCompareMode(doc) ? 'compare' : 'single'
  const out: ReportChartSvg[] = []
  for (const itemIndex of visibleItems) {
    const item = doc.items[itemIndex]
    if (!item) continue
    const base: ItemBuildOptions = {
      mode,
      showMean: true,
      showLegend: false,
      showRawLines: mode === 'single' && item.series.length <= 4,
      overlays: [],
      groupNames,
      colors: theme.colors,
      meanColor: theme.meanColor,
      textColor: theme.textColor,
      axisLineColor: theme.axisLineColor,
      splitLineColor: theme.splitLineColor,
      labelColor: theme.labelColor,
      titleText: item.name,
      itemColor: theme.colors[0],
    }
    out.push({
      itemIndex,
      overviewSvg: renderSvg(buildItemOption(item, { ...base, showLegend: false }), 360, 180),
      detailSvg: renderSvg(buildItemOption(item, { ...base, showLegend: true }), 720, 300),
    })
  }
  return out
}
