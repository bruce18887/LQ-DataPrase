import { describe, expect, it } from 'vitest'
import { buildReportHtml, escapeHtml } from '../../src/pages/weight/reportBuilder'
import { renderSvg } from '../../src/pages/weight/reportSsr'
import type { WeightWorkspaceDocDto } from '../../src/pages/weight/weightWorkspaceTypes'

function mkScope(mean: (number | null)[]) {
  return {
    mean,
    stats: { n: mean.map(() => 1), mean, std: mean.map(() => null),
      min: mean, max: mean, missing: mean.map(() => 0) },
    flip: null,
  }
}

function mkDoc(compare: boolean): WeightWorkspaceDocDto {
  const series = [
    { name: 'BG', display: 'BG', source_id: 's1', group: 1 as const, values: [0.1, 0.2], decimals: 5 },
    ...(compare ? [{ name: 'BG(2)', display: 'BG(2)', source_id: 's2', group: 2 as const,
      values: [0.3, 0.5], decimals: 5 }] : []),
  ]
  return {
    sources: [
      { id: 's1', name: 'old.txt', kind: 'trimtable', group: 1, ok: true,
        hash: 'a'.repeat(64), error: null, series_count: 1, dut_count: null,
        items: ['BG'], filtered_values: 2 },
      ...(compare ? [{ id: 's2', name: 'new.txt', kind: 'trimtable' as const, group: 2 as const,
        ok: true, hash: 'b'.repeat(64), error: null, series_count: 1, dut_count: null,
        items: ['BG'], filtered_values: 0 }] : []),
    ],
    items: [{
      name: 'BG', width: 2, unit: 'V', flip_hint: null, excluded_chips: [], series,
      combined: mkScope([0.2, 0.35]),
      groups: { '1': mkScope([0.1, 0.2]), '2': mkScope(compare ? [0.3, 0.5] : [null, null]) },
    }],
    code_max: 1,
    counters: { items: 1, series: series.length, dut: 0, filtered_values: 2, missing_cells: 0 },
    quality: {
      item_consistency: { item_count: 1, inconsistent: false, per_source: [], partial_items: [] },
      missing_patterns: [],
    },
  }
}

const SVGS = [{ itemIndex: 0, overviewSvg: '<svg id="ov"></svg>', detailSvg: '<svg id="dt"></svg>' }]

describe('reportBuilder', () => {
  it('escapeHtml escapes the five characters', () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`))
      .toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;')
  })

  it('single-group report has provenance, svgs, mean table, search and print css', () => {
    const html = buildReportHtml({
      title: 'BG 报告', doc: mkDoc(false), groupNames: { 1: '', 2: '' },
      visibleItems: [0], svgs: SVGS, generatedAt: '2026-12-15T10:00:00+08:00',
      toolVersion: '2.0.0',
    })
    expect(html).toContain('<!doctype html>')
    expect(html).toContain('<title>BG 报告</title>')
    expect(html).toContain('生成时间：2026-12-15T10:00:00+08:00')
    expect(html).toContain('工具版本：2.0.0')
    expect(html).toContain('old.txt')
    expect(html).toContain('a'.repeat(16))
    expect(html).toContain('内嵌原始数据，外发前确认保密要求')
    expect(html).toContain('<svg id="ov"></svg>')
    expect(html).toContain('<svg id="dt"></svg>')
    expect(html).toContain('<th>均值</th>')
    expect(html).toContain('id="report-search"')
    expect(html).toContain('@media print')
    expect(html).toContain('A4 landscape')
    expect(html).not.toContain('report-only-diff')
  })

  it('compare report adds diff filter and Δ row with group names', () => {
    const html = buildReportHtml({
      title: '对比', doc: mkDoc(true), groupNames: { 1: '旧版', 2: '新版' },
      visibleItems: [0], svgs: SVGS, generatedAt: '2026-12-15T10:00:00+08:00',
    })
    expect(html).toContain('id="report-only-diff"')
    expect(html).toContain('<th>旧版 均值</th>')
    expect(html).toContain('<th>新版 均值</th>')
    expect(html).toContain('<th>Δ</th>')
    expect(html).toContain('data-diff-pct="66.6')
  })

  it('escapes user-controlled text everywhere', () => {
    const doc = mkDoc(false)
    doc.items[0].name = '<img src=x onerror=alert(1)>'
    doc.items[0].unit = 'V"<x>'
    doc.sources[0].name = '<b>evil</b>'
    const html = buildReportHtml({
      title: '</title><script>alert(1)</script>', doc, groupNames: { 1: '', 2: '' },
      visibleItems: [0], svgs: SVGS, generatedAt: '2026-12-15T00:00:00Z',
    })
    expect(html).not.toContain('<script>alert(1)')
    expect(html).not.toContain('<img src=x onerror=alert(1)>')
    expect(html).not.toContain('<b>evil</b>')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })
})

describe('reportSsr', () => {
  it('renders an offscreen svg without a DOM container', () => {
    const svg = renderSvg({
      animation: false,
      xAxis: { type: 'value' },
      yAxis: { type: 'value' },
      series: [{ type: 'line', data: [[0, 1], [1, 2]] }],
    } as any, 320, 180)
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('</svg>')
  })
})
