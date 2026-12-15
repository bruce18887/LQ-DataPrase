/** 静态可打印 HTML 报告组装（纯函数，spec §7.5）。所有用户可控文本必须经过 escapeHtml。 */
import type { GroupNames, WeightItemDto, WeightWorkspaceDocDto } from './weightWorkspaceTypes'
import { compareMetrics, groupLabel, isCompareMode } from './weightWorkspaceTypes'
import { formatWeightLabel } from './weightChartOption'

export const REPORT_TOOL_VERSION = '2.0.0'
export const REPORT_CONFIDENTIALITY = '内嵌原始数据，外发前确认保密要求'
export const REPORT_DIFF_THRESHOLD_PCT = 0.5

export interface ReportChartSvg {
  itemIndex: number
  overviewSvg: string
  detailSvg: string
}

export interface ReportInput {
  title: string
  doc: WeightWorkspaceDocDto
  groupNames: GroupNames
  visibleItems: number[]
  svgs: ReportChartSvg[]
  generatedAt: string
  toolVersion?: string
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function meanTableHtml(item: WeightItemDto, compare: boolean, groupNames: GroupNames): string {
  const codes = Array.from({ length: item.width }, (_, b) => `<th>${b}</th>`).join('')
  const row = (label: string, values: (number | null)[]) =>
    `<tr><th>${escapeHtml(label)}</th>${values
      .map((v) => `<td>${escapeHtml(formatWeightLabel(v))}</td>`).join('')}</tr>`
  let rows: string
  if (compare) {
    const m1 = item.groups['1'].mean
    const m2 = item.groups['2'].mean
    const diff = Array.from({ length: item.width }, (_, b) => {
      const a = m1[b]
      const c = m2[b]
      return a != null && c != null ? c - a : null
    })
    rows = row(`${groupLabel(groupNames, 1)} 均值`, m1)
      + row(`${groupLabel(groupNames, 2)} 均值`, m2)
      + row('Δ', diff)
  } else {
    rows = row('均值', item.combined.mean)
  }
  return `<table class="mean-table"><thead><tr><th>Item / Code</th>${codes}</tr></thead>`
    + `<tbody>${rows}</tbody></table>`
}

const STYLE = `
*{box-sizing:border-box}body{margin:0;padding:24px;font-family:system-ui,"Segoe UI",sans-serif;color:#1f2937;background:#fff}
h1{font-size:20px;margin:0 0 8px}h2{font-size:16px;margin:20px 0 10px}h3{font-size:13px;margin:0 0 6px}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.report-head{border-bottom:1px solid #d1d5db;padding-bottom:12px;margin-bottom:8px}
.confidential{color:#b45309;font-size:12px;margin:4px 0}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.provenance{display:flex;flex-wrap:wrap;gap:4px 18px;padding:0;margin:8px 0;list-style:none;font-size:12px;color:#4b5563}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.sources{font-size:12px;color:#4b5563}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.toolbar{display:flex;gap:14px;align-items:center;margin-top:10px;font-size:12px}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.overview-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
.overview-card{display:block;border:1px solid #d1d5db;border-radius:6px;padding:8px;text-decoration:none;color:inherit;break-inside:avoid}
.overview-card svg,.item-detail svg{width:100%;height:auto;display:block}
.item-detail{border:1px solid #d1d5db;border-radius:6px;padding:12px;margin:12px 0;break-inside:avoid}
.mean-table{border-collapse:collapse;margin-top:10px;font-size:11px;width:100%}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.mean-table th,.mean-table td{border:1px solid #e5e7eb;padding:2px 5px;text-align:right;white-space:nowrap}
.mean-table th:first-child{text-align:left}
@media print{@page{size:A4 landscape;margin:10mm}body{padding:0}.toolbar{display:none}.overview-grid{grid-template-columns:repeat(3,1fr)}a{color:inherit}}
`

const SCRIPT = `(function(){var s=document.getElementById('report-search');var d=document.querySelector('.diff-filter input');var els=Array.prototype.slice.call(document.querySelectorAll('[data-item]'));function apply(){var q=((s&&s.value)||'').trim().toLowerCase();var on=!!(d&&d.checked);els.forEach(function(el){var name=(el.getAttribute('data-item')||'').toLowerCase();var pct=parseFloat(el.getAttribute('data-diff-pct')||'');var show=(!q||name.indexOf(q)>=0)&&(!on||pct>=${REPORT_DIFF_THRESHOLD_PCT});el.style.display=show?'':'none';});}if(s)s.addEventListener('input',apply);if(d)d.addEventListener('change',apply);})();`

export function buildReportHtml(input: ReportInput): string {
  const { doc, groupNames, svgs } = input
  const title = escapeHtml(input.title || 'Trim Weight 报告')
  const compare = isCompareMode(doc)
  const svgBy = new Map(svgs.map((s) => [s.itemIndex, s]))
  const items = input.visibleItems
    .map((index) => ({ index, item: doc.items[index] }))
    .filter((x): x is { index: number; item: WeightItemDto } => !!x.item)
  const okSources = doc.sources.filter((s) => s.ok)
  const sourceRows = okSources.map((s) =>
    `<li>${escapeHtml(s.name)} · ${escapeHtml(s.kind)} · <code>${escapeHtml(s.hash.slice(0, 16))}</code></li>`).join('')
  const excluded = doc.items.reduce((n, it) => n + it.excluded_chips.length, 0)
  const basis = compare ? '双组均值分别计算' : '全部曲线'
  const pctOf = (item: WeightItemDto) =>
    compare ? (compareMetrics(item)?.maxRelDiffPct ?? '') : ''
  const overview = items.map(({ index, item }) => {
    const s = svgBy.get(index)
    return `<a class="overview-card" href="#item-${index}" data-item="${escapeHtml(item.name)}"`
      + ` data-diff-pct="${escapeHtml(pctOf(item))}"><h3>${escapeHtml(item.name)}</h3>`
      + `${s?.overviewSvg ?? ''}</a>`
  }).join('\n')
  const details = items.map(({ index, item }) => {
    const s = svgBy.get(index)
    const unit = item.unit ? ` (${escapeHtml(item.unit)})` : ''
    return `<article class="item-detail" id="item-${index}" data-item="${escapeHtml(item.name)}"`
      + ` data-diff-pct="${escapeHtml(pctOf(item))}"><h3>${escapeHtml(item.name)}${unit}</h3>`
      + `${s?.detailSvg ?? ''}${meanTableHtml(item, compare, groupNames)}</article>`
  }).join('\n')
  const diffFilter = compare
    ? `<label class="diff-filter"><input id="report-only-diff" type="checkbox"> 仅看差异 ≥ ${REPORT_DIFF_THRESHOLD_PCT}% 的 Item</label>`
    : ''
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<header class="report-head">
  <h1>${title}</h1>
  <p class="confidential">⚠ ${REPORT_CONFIDENTIALITY}</p>
  <ul class="provenance">
    <li>生成时间：${escapeHtml(input.generatedAt)}</li>
    <li>工具版本：${escapeHtml(input.toolVersion ?? REPORT_TOOL_VERSION)}</li>
    <li>样本数：${doc.counters.series} 条曲线</li>
    <li>参与均值：${basis}</li>
    <li>异常剔除：${doc.counters.filtered_values} 个值（|v| ≥ 1e30）</li>
    <li>离群剔除：${excluded} 条</li>
    <li>缺失单元格：${doc.counters.missing_cells}</li>
  </ul>
  <details class="sources"><summary>源文件（${okSources.length}）</summary><ul>${sourceRows}</ul></details>
  <div class="toolbar">
    <input id="report-search" type="search" placeholder="搜索测试项…" aria-label="搜索测试项">
    ${diffFilter}
  </div>
</header>
<main>
  <section class="overview"><h2>全体概览</h2><div class="overview-grid">${overview}</div></section>
  <section class="details"><h2>逐项详情</h2>${details}</section>
</main>
<script>${SCRIPT}</script>
</body>
</html>`
}
