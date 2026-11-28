/**
 * 晶圆图 ECharts option 构建（从 WaferMapPanel.vue 外移，2026-11-27）。
 *
 * 外移动机：面板要加「缩放跟随的 die 尺寸 + Bin 标注 + 导出对话框」，组件会撞
 * 项目 600 行上限；与 scatter-option.ts / matrix-option.ts 同款处理。
 *
 * 缩放口径：die 是 scatter 的 rect symbol，像素尺寸不随 dataZoom 变化 ——
 * 这里把「基准尺寸 × 缩放倍数」算成 symbolSize，由调用方在 datazoom 事件里
 * 合并更新（`dieSeriesPatch`），因此不需要重建 option。
 *
 * 性能口径：晶圆图固定 canvas 且关闭动画。小晶圆（<5000 点）原先把渲染器交回
 * 账号设置（默认 SVG）并开动画，拖动/缩放的逐帧补丁会不断重播尺寸过渡，表现为
 * 卡顿 + 闪烁；canvas 一次重绘量固定，补丁再由 `shouldPatchDieSeries` 去抖。
 */

import { chartFontSize } from '../../../theme/typography'
import { buildChartToolbox, getSiteColors8 } from '../../../utils/chart-bar'

/** die 方块的像素口径：基准按真实 die_size / 坐标 span 换算，下限 1.6px（预览稿口径）。 */
export const DIE_BASE_MIN_PX = 1.6
/** 放大到多少像素才在方块中央写 Bin 号（再小就糊成一团）。 */
export const DIE_LABEL_MIN_PX = 12
/** 继续放大也不让方块无限撑开，免得单 die 占满半屏。 */
export const DIE_SIZE_CAP_PX = 64
/** 旧实现按 600px 数据区高度把 die_size 折成像素（与 localHeight 无关）。 */
const DIE_BASE_VIEW_PX = 600

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch])
}

/** tooltip 里的数值：缺省侧显示 '-'，其余 6 位有效数字（与排除 chip 同口径）。 */
export function fmtTooltipNumber(value: unknown): string {
  if (value === null || value === undefined || value === '') return '-'
  const n = Number(value)
  return Number.isFinite(n) ? String(Number(n.toPrecision(6))) : '-'
}

function failDetailLine(label: string, item: any): string {
  return `${label}: ${escapeHtml(item?.param)} = ${fmtTooltipNumber(item?.value)}`
    + ` (Min ${fmtTooltipNumber(item?.min)}, Max ${fmtTooltipNumber(item?.max)})`
}

/**
 * 悬停的 fail 测试项行（纯函数，T2 钉文案与转义）：
 * 首/末不同各一行；同一项只一行；无测试项失败时区分「仅 Bin」与「无 fail」。
 */
export function failItemTooltipLines(point: any): string[] {
  const first = point?.fail_first
  const last = point?.fail_last
  if (first && last && first.param === last.param) {
    return [failDetailLine('Fail 测试项（首=末）', first)]
  }
  const lines: string[] = []
  if (first) lines.push(failDetailLine('首个 Fail', first))
  if (last) lines.push(failDetailLine('末个 Fail', last))
  if (lines.length) return lines
  return [point?.only_bin_fail ? '仅 Bin 失败' : '无 fail 测试项']
}

export interface WaferThemeColors {
  textColor: string
  tooltipBg: string
  tooltipBorder: string
  tooltipText: string
  successColor: string
  warnColor: string
  errorColor: string
}

export interface WaferZoomWindow {
  xStart: number
  xEnd: number
  yStart: number
  yEnd: number
}

export interface WaferOptionInput {
  data: any
  colorBy: string
  zoneMode: boolean
  showEdge: boolean
  isDark: boolean
  paramScale: { lo: number; hi: number; label: string } | null
  /** 调用方（组件）已按 param 值算好的归一口径；null = 不可用 */
  param: string
  colors: WaferThemeColors
  zoom: WaferZoomWindow
  diePx: number
  showBinLabels: boolean
}

export interface WaferOptionResult {
  option: any
  /** 「参数值」着色降级注记（组件展示在卡片底部） */
  note: string
  /** 可随缩放更新的 die 系列 id（调用方用 `dieSeriesPatch` 合并） */
  dieSeriesIds: string[]
}

/** 基准 die 像素：按真实 die_size 与坐标 span 的比例换算。 */
export function computeDieBaseSize(wafer: any, points: any[]): number {
  if (!wafer?.die_size || !points?.length) return 8
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const p of points) {
    if (p.x < x0) x0 = p.x
    if (p.x > x1) x1 = p.x
    if (p.y < y0) y0 = p.y
    if (p.y > y1) y1 = p.y
  }
  const span = Math.max(x1 - x0, y1 - y0) || 1
  return Math.max(DIE_BASE_MIN_PX, (wafer.die_size / span) * DIE_BASE_VIEW_PX * 0.86)
}

/** dataZoom 百分比窗口 → 缩放倍数。两轴各算一个，取小的那个防重叠。 */
export function zoomScaleFromWindow(z: WaferZoomWindow): number {
  const kx = 100 / Math.max(1, z.xEnd - z.xStart)
  const ky = 100 / Math.max(1, z.yEnd - z.yStart)
  return Math.max(1, Math.min(kx, ky))
}

export function diePixelSize(basePx: number, scale: number): number {
  return Math.min(DIE_SIZE_CAP_PX, Math.max(DIE_BASE_MIN_PX, basePx * scale))
}

export function shouldShowBinLabels(px: number): boolean {
  return px >= DIE_LABEL_MIN_PX
}

/** die 方块中央的 Bin 号标签（白描边保证在绿/红底上都可读）。 */
export function dieLabelCfg(show: boolean, px: number) {
  return {
    show,
    position: 'inside',
    formatter: (p: any) => (p?.data?.bin != null ? String(p.data.bin) : ''),
    fontSize: Math.max(8, Math.min(14, Math.round(px * 0.5))),
    color: '#111',
    textBorderColor: 'rgba(255,255,255,0.85)',
    textBorderWidth: 1,
  }
}

/** 缩放时只合并 die 系列的 symbolSize + label，不重建数据。 */
export function dieSeriesPatch(ids: string[], px: number, showLabels: boolean) {
  return ids.map((id) => ({
    id,
    symbolSize: [px, px],
    label: dieLabelCfg(showLabels, px),
  }))
}

/** 补丁守卫：平移（窗口宽度不变 → 尺寸不变）与亚像素抖动都不重发 setOption。 */
export function shouldPatchDieSeries(
  lastPx: number, lastShowLabels: boolean, px: number, showLabels: boolean,
): boolean {
  return showLabels !== lastShowLabels || Math.abs(px - lastPx) >= 0.05
}

function toPt(p: any, normalized?: number) {
  return {
    value: [p.x, p.y, ...(normalized != null ? [normalized] : [])],
    serial: p.serial, bin: p.bin, site: p.site, status: p.status,
    // 悬停首/末 fail 项：只在后端给字段时带出，避免给一万多个 Pass 点塞空键。
    ...(p.fail_first ? { fail_first: p.fail_first } : {}),
    ...(p.fail_last ? { fail_last: p.fail_last } : {}),
    ...(p.only_bin_fail ? { only_bin_fail: true } : {}),
  }
}

/**
 * Pass/Fail/分区/参数值渐变色（双主题）。night 经 CVD 色盲模拟验证：
 * Pass 蓝 #4facfe / Fail 橙 #ff9f43 为主色对（protan+deutan ΔE≥18），
 * 分区 绿/金/粉 与主色对全部 ΔE≥15；light 保持原值。
 */
export function waferPalette(isDark: boolean) {
  return isDark
    ? { pass: '#4facfe', fail: '#ff9f43', zoneCenter: '#38ef7d', zoneMid: '#fdd835', zoneEdge: '#fb7185' }
    : { pass: '#2ECC71', fail: '#E74C3C', zoneCenter: '#2ECC71', zoneMid: '#F39C12', zoneEdge: '#E74C3C' }
}

export function buildWaferOption(input: WaferOptionInput): WaferOptionResult {
  const { data, colorBy, zoneMode, showEdge, isDark, paramScale, colors } = input
  if (!data) return { option: {}, note: '', dieSeriesIds: [] }
  const tc = colors.textColor
  const palette = waferPalette(isDark)
  const pts: any[] = data.points || []
  const wafer = data.wafer
  const series: any[] = []
  const dieSeriesIds: string[] = []
  const sym = { symbol: 'rect', symbolSize: [input.diePx, input.diePx] }
  let note = ''

  const pushDie = (id: string, item: any) => {
    dieSeriesIds.push(id)
    series.push({ ...item, id, label: dieLabelCfg(input.showBinLabels, input.diePx) })
  }

  const pushResultSeries = () => {
    pushDie('die-pass', {
      name: 'Pass', type: 'scatter', ...sym,
      data: pts.filter((p: any) => p.status === 'Pass').map((p: any) => toPt(p)),
      itemStyle: { color: palette.pass, opacity: 0.9 },
    })
    pushDie('die-fail', {
      name: 'Fail', type: 'scatter', ...sym,
      data: pts.filter((p: any) => p.status === 'Fail').map((p: any) => toPt(p)),
      itemStyle: { color: palette.fail, opacity: 0.95 },
    })
  }

  if (zoneMode && wafer) {
    /* 分区模式：按 die 距心半径落 1/3·2/3 环带，与后端 compute_wafer_zone_stats
       同口径（hypot 距离 + bounds [r/3, 2r/3]，末区兜底）。 */
    const cx = wafer.center_x
    const cy = wafer.center_y
    const r = wafer.radius
    const zoneDefs = [
      { name: '中心区', color: palette.zoneCenter, upper: r / 3 },
      { name: '中间区', color: palette.zoneMid, upper: (r * 2) / 3 },
      { name: '边缘区', color: palette.zoneEdge, upper: Infinity },
    ]
    if (cx != null && cy != null && r > 0) {
      const buckets = new Map<string, any[]>()
      for (const p of pts) {
        const d = Math.hypot(p.x - cx, p.y - cy)
        const zd = zoneDefs.find((z) => d <= z.upper)!
        if (!buckets.has(zd.name)) buckets.set(zd.name, [])
        buckets.get(zd.name)!.push(toPt(p))
      }
      for (const zd of zoneDefs) {
        pushDie(`die-zone-${zd.name}`, {
          name: zd.name, type: 'scatter', ...sym,
          data: buckets.get(zd.name) ?? [], itemStyle: { color: zd.color, opacity: 0.9 },
        })
      }
      for (const k of [1 / 3, 2 / 3]) {
        const ringPts: number[][] = []
        for (let i = 0; i < 120; i++) {
          const a = (2 * Math.PI * i) / 120
          ringPts.push([cx + r * k * Math.cos(a), cy + r * k * Math.sin(a)])
        }
        series.push({
          name: `环带 ${k.toFixed(2)}R`, type: 'scatter', symbol: 'circle', symbolSize: 1.5,
          data: ringPts.map((pt) => ({ value: pt })), itemStyle: { color: tc, opacity: 0.5 },
          silent: true, z: 1,
        })
      }
    }
  } else if (colorBy === 'param' && paramScale) {
    /* 参数值着色：单系列 + continuous visualMap（绿→红）；NaN 值灰档「无值」 */
    const scale = paramScale
    const withVal: any[] = []
    const noVal: any[] = []
    for (const p of pts) {
      const t = typeof p.value === 'number' && Number.isFinite(p.value)
        ? Math.max(0, Math.min(1, (p.value - scale.lo) / (scale.hi - scale.lo)))
        : null
      ;(t == null ? noVal : withVal).push(toPt(p, t ?? undefined))
    }
    if (!withVal.length) {
      note = '所选参数在坐标有效点上无有效值，已回落判定结果着色'
      pushResultSeries()
    } else {
      pushDie('die-param', {
        name: input.param || '参数值', type: 'scatter', ...sym,
        data: withVal, itemStyle: { opacity: 0.9 },
      })
      if (noVal.length) {
        pushDie('die-noval', {
          name: '无值', type: 'scatter', ...sym,
          data: noVal, itemStyle: { color: '#9ca3af', opacity: 0.9 },
        })
      }
    }
  } else if (colorBy === 'param') {
    note = '所选参数在坐标有效点上无有效值，已回落判定结果着色'
    pushResultSeries()
  } else if (colorBy === 'bin' && pts.some((p: any) => p.bin != null)) {
    const binMap = new Map<string, any[]>()
    for (const p of pts) {
      const g = p.bin == null ? '无 Bin' : String(p.bin)
      if (!binMap.has(g)) binMap.set(g, [])
      binMap.get(g)!.push(toPt(p))
    }
    const sitePalette = getSiteColors8(isDark)
    Array.from(binMap.keys())
      .sort((a, b) => (Number(a) - Number(b)) || a.localeCompare(b))
      .forEach((binName, idx) => {
        pushDie(`die-bin-${binName}`, {
          name: `Bin ${binName}`, type: 'scatter', ...sym,
          data: binMap.get(binName)!, itemStyle: { color: sitePalette[idx % 8], opacity: 0.9 },
        })
      })
  } else if (colorBy === 'site' && pts.some((p: any) => p.color_group)) {
    const siteMap = new Map<string, any[]>()
    for (const p of pts) {
      const g = p.color_group || 'Unknown'
      if (!siteMap.has(g)) siteMap.set(g, [])
      siteMap.get(g)!.push(toPt(p))
    }
    Array.from(siteMap.keys()).sort().forEach((siteName, idx) => {
      pushDie(`die-site-${siteName}`, {
        name: siteName, type: 'scatter', ...sym,
        data: siteMap.get(siteName)!,
        itemStyle: { color: getSiteColors8(isDark)[idx % 8], opacity: 0.9 },
      })
    })
  } else {
    pushResultSeries()
  }

  // 边界圆 + Notch（分区模式下被环带视觉取代）
  if (wafer && showEdge && !zoneMode) {
    const cx = wafer.center_x
    const cy = wafer.center_y
    const r = wafer.radius
    if (cx != null && cy != null && r > 0) {
      const circlePoints: number[][] = []
      for (let i = 0; i < 200; i++) {
        const a = (2 * Math.PI * i) / 200
        circlePoints.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
      }
      series.push({ name: 'Wafer Edge', type: 'scatter', symbol: 'circle', symbolSize: 1, data: circlePoints.map((pt) => ({ value: pt })), itemStyle: { color: '#B0BEC5', borderColor: '#78909C', borderWidth: 1.5 }, silent: true, z: 0 })
      const notchPoints: number[][] = []
      for (let i = 0; i < 20; i++) {
        const a = Math.PI / 2 - 0.02 + (0.04 * i) / 19
        notchPoints.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
      }
      series.push({ name: 'Notch', type: 'scatter', symbol: 'circle', symbolSize: 1, data: notchPoints.map((pt) => ({ value: pt })), itemStyle: { color: '#90A4AE' }, silent: true, z: 0 })
    }
  }

  const stats = data.stats || {}
  const yieldRate = pts.length > 0 ? ((100 * (stats.pass_count || 0)) / pts.length).toFixed(1) : '0.0'
  let subtext = `Total: ${pts.length} | Yield: ${yieldRate}%`
  if (colorBy === 'param' && paramScale && !zoneMode) subtext += ` | ${paramScale.label}`

  const option: any = {
    animation: false,
    title: { text: 'Wafer Map', subtext, left: 'center', textStyle: { fontSize: chartFontSize.base, fontWeight: 'bold', color: tc }, subtextStyle: { fontSize: chartFontSize.dense, color: tc } },
    tooltip: {
      trigger: 'item',
      formatter: (p: any) => {
        if (!p.value || !Array.isArray(p.value)) return escapeHtml(p.name)
        const d = p.data
        let h = `<b>${escapeHtml(d.status || p.seriesName)}</b><br/>X: ${p.value[0]} | Y: ${p.value[1]}<br/>`
        if (d.serial != null) h += `Serial: ${escapeHtml(d.serial)}<br/>`
        if (d.bin != null) h += `Bin: ${escapeHtml(d.bin)}<br/>`
        if (d.site != null) h += `Site: ${escapeHtml(d.site)}<br/>`
        for (const line of failItemTooltipLines(d)) h += `${line}<br/>`
        return h
      },
      backgroundColor: colors.tooltipBg,
      borderColor: colors.tooltipBorder,
      textStyle: { color: colors.tooltipText },
      extraCssText: 'box-shadow:0 2px 8px rgba(0,0,0,0.15);border-radius:4px;padding:8px 12px;',
    },
    legend: { data: series.map((s: any) => s.name), bottom: 10, type: 'scroll', textStyle: { color: tc } },
    toolbox: buildChartToolbox({
      name: 'WaferMap',
      extra: { dataZoom: { title: { zoom: '缩放', back: '还原' } }, restore: { title: '还原' } },
      right: 20, top: 20,
    }),
    grid: { left: 50, right: 60, top: 60, bottom: 50 },
    xAxis: { type: 'value', name: data.x_col ?? 'X', nameTextStyle: { color: tc }, scale: true, axisLabel: { formatter: (v: number) => v.toFixed(0), color: tc } },
    yAxis: { type: 'value', name: data.y_col ?? 'Y', nameTextStyle: { color: tc }, scale: true, axisLabel: { formatter: (v: number) => v.toFixed(0), color: tc } },
    // 纯 inside 缩放（滚轮/拖拽），不挂 slider 条：滑块会压住晶圆边缘并争夺空间。
    // start/end 由当前缩放窗口回填，重建 option（换着色/换文件）时不会把缩放重置。
    dataZoom: [
      { id: 'wafer-zoom-x', type: 'inside', xAxisIndex: 0, start: input.zoom.xStart, end: input.zoom.xEnd },
      { id: 'wafer-zoom-y', type: 'inside', yAxisIndex: 0, start: input.zoom.yStart, end: input.zoom.yEnd },
    ],
    series,
  }
  if (colorBy === 'param' && paramScale && !zoneMode) {
    option.visualMap = {
      show: false, min: 0, max: 1, calculable: false,
      inRange: { color: [colors.successColor, colors.warnColor, colors.errorColor] },
      dimension: 2,
      seriesIndex: 0,
    }
  }
  return { option, note, dieSeriesIds }
}
