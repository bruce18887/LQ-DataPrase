# apps/weight/xlsx_workspace.py
"""工作区 v2 → xlsx：总览 + 每项工作表（原生散点折线图 + 明细数据，spec §7.1）。

口径：

- 单组 ≤4 系列：图 = 可见槽位原始线（圆点、槽位线型、项色）+（show_mean 时）均值细虚线带 5 位数值标签；
- 单组 >4 系列：数值表仍含全部系列行 + 均值行；图只画均值线（恒画）；
- 双组（文档同时有组 1/组 2 数据）：总览追加 `N_{组1名}/N_{组2名}/MaxAbsDiff/MeanAbsDiff/MaxRelDiffPct(%)`，
  分项表在系列名后加「组」列，图只画两条组均值线（组色 `palette[0]`/`palette[1]`，无标签）；
- `visible_items` 是 Item **下标**列表（None → 全可见），脏条目按不可见处理；
- 原始值 number_format 跟随 `series.decimals`；均值固定 5 位（`MEAN_DECIMALS`）；
- 缺失一律空/None，绝不填 0。

色板必填关键字参数（漏传 TypeError，不静默回退默认板）；`DEFAULT_PALETTE` 只是「调用方给了
畸形色」时的逐项回退（与 `apps/weight/xlsx.py` 同口径），不是第二处色板真源。
"""
from __future__ import annotations

import io
import re
from typing import Sequence

from openpyxl import Workbook
from openpyxl.chart import Reference, ScatterChart, Series
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.marker import Marker
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.drawing.line import LineProperties
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from apps.common.sheet_names import unique_sheet_names
from apps.export.fonts import EXCEL_FONT_FAMILY

SUMMARY_SHEET = '总览'
SUMMARY_HEADERS = ('序号', '测试项', '系列数', '数据点数', '最长 Code', '最小权重', '最大权重')
COMPARE_HEADERS = ('MaxAbsDiff', 'MeanAbsDiff', 'MaxRelDiffPct(%)')
DETAIL_COL_SOURCE_INDEX = 1
DETAIL_COL_NAME = 2
DETAIL_COL_GROUP = 3
DETAIL_RETURN_ROW = 23
DETAIL_HEADER_ROW = 24
DETAIL_FIRST_DATA_ROW = 25
CHART_ANCHOR = 'A1'
PT = 12700
LINE_WIDTH = int(1.25 * PT)
MEAN_WIDTH = int(1.5 * PT)
MEAN_DASH = 'dash'
MARKER_SIZE = 4
RAW_DASH = ('solid', 'dash', 'dot', 'dashDot')
CODE_COL_WIDTH = 12
NAME_COL_WIDTH = 22
INDEX_COL_WIDTH = 8
GROUP_COL_WIDTH = 16
ALT_FILL = 'F7F7F8'
CHART_WIDTH_CM = 16
CHART_HEIGHT_CM = 11
MEAN_DECIMALS = 5
DEFAULT_PALETTE = ('2563EB', '047857', 'D97706', 'B91C1C', '0284C7', '86198F', '475569', '0D9488')
MEAN_COLOR_DEFAULT = '4B5563'
_HEX_RE = re.compile(r'[0-9a-fA-F]{6}')

HEADER_FILL = PatternFill('solid', fgColor='4472C4')
HEADER_FONT = Font(name=EXCEL_FONT_FAMILY, color='FFFFFF', bold=True, size=11)
HEADER_ALIGNMENT = Alignment(horizontal='center', vertical='center', wrap_text=True)
LINK_FONT = Font(name=EXCEL_FONT_FAMILY, size=11, color='0563C1')


def _hex(value, fallback: str) -> str:
    """6 位十六进制（可带 `#`）→ 大写；其余一律回退，绝不把脏串塞进 XML。"""
    v = str(value or '').strip().lstrip('#')
    return v.upper() if _HEX_RE.fullmatch(v) else fallback


def _fmt(decimals: int) -> str:
    d = max(int(decimals or 0), 0)
    return '0' if d <= 0 else '0.' + '0' * d


def _sheet_link(sheet: str) -> str:
    return "#'" + sheet.replace("'", "''") + "'!A1"


def _gname(group_names: dict | None, g: int) -> str:
    raw = (group_names or {}).get(g) or (group_names or {}).get(str(g)) or ''
    return str(raw).strip() or f'组{g}'


def _is_compare(doc: dict) -> bool:
    has1 = any(s['group'] == 1 for it in doc['items'] for s in it['series'])
    has2 = any(s['group'] == 2 for it in doc['items'] for s in it['series'])
    return has1 and has2


def _compare_stats(item: dict):
    m1 = item['groups']['1']['mean']
    m2 = item['groups']['2']['mean']
    diffs = []
    max_rel = 0.0
    for b in range(item['width']):
        a = m1[b] if b < len(m1) else None
        c = m2[b] if b < len(m2) else None
        if a is None or c is None:
            continue
        d = c - a
        diffs.append(d)
        scale = max(abs(a), abs(c))
        if scale > 1e-12:
            max_rel = max(max_rel, abs(d) / scale * 100)
    if not diffs:
        return None
    return max(abs(d) for d in diffs), sum(abs(d) for d in diffs) / len(diffs), max_rel


def _visible_indexes(items: list[dict], visible_items) -> set[int]:
    if visible_items is None:
        return set(range(len(items)))
    wanted = set()
    for raw in visible_items:
        try:
            wanted.add(int(raw))
        except (TypeError, ValueError):
            continue
    return wanted


def _write_summary(ws, items, visible: set[int], names: dict[int, str],
                   compare: bool, group_names) -> None:
    headers = list(SUMMARY_HEADERS)
    if compare:
        headers += [f'N_{_gname(group_names, 1)}', f'N_{_gname(group_names, 2)}', *COMPARE_HEADERS]
    for col, h in enumerate(headers, 1):
        cell = ws.cell(1, col, h)
        cell.fill, cell.font, cell.alignment = HEADER_FILL, HEADER_FONT, HEADER_ALIGNMENT
    row = 2
    for idx, it in enumerate(items):
        if idx not in visible:
            continue
        raw = [v for s in it['series'] for v in s['values'] if v is not None]
        longest = max((len(s['values']) for s in it['series']), default=0)
        ws.cell(row, 1, row - 1).alignment = HEADER_ALIGNMENT
        link = ws.cell(row, 2, it['name'])
        link.hyperlink = _sheet_link(names[idx])
        link.font = LINK_FONT
        ws.cell(row, 3, len(it['series'])).alignment = HEADER_ALIGNMENT
        ws.cell(row, 4, sum(len(s['values']) for s in it['series'])).alignment = HEADER_ALIGNMENT
        ws.cell(row, 5, max(longest - 1, 0)).alignment = HEADER_ALIGNMENT
        ws.cell(row, 6, min(raw) if raw else 'N/A').alignment = HEADER_ALIGNMENT
        ws.cell(row, 7, max(raw) if raw else 'N/A').alignment = HEADER_ALIGNMENT
        if compare:
            n1 = sum(1 for s in it['series'] if s['group'] == 1)
            n2 = sum(1 for s in it['series'] if s['group'] == 2)
            cs = _compare_stats(it)
            values = [n1, n2] + (list(cs) if cs else ['N/A', 'N/A', 'N/A'])
            for offset, v in enumerate(values):
                ws.cell(row, 8 + offset, v).alignment = HEADER_ALIGNMENT
        row += 1
    widths = [8, 40, 10, 12, 12, 16, 16] + ([14, 14, 14, 14, 18] if compare else [])
    for col, w in enumerate(widths[:len(headers)], 1):
        ws.column_dimensions[get_column_letter(col)].width = w


def _build_chart(ws, item: dict, chart_rows: list[dict], code_start: int, group_max: int,
                 compare: bool, pal: Sequence[str], mean_hex: str):
    chart = ScatterChart(scatterStyle='lineMarker')
    chart.style = 1
    chart.graphical_properties = GraphicalProperties(
        solidFill='FFFFFF', ln=LineProperties(solidFill='D9D9D9'))
    chart.x_axis.axPos = 'b'
    chart.y_axis.axPos = 'l'
    for ax in (chart.x_axis, chart.y_axis):
        ax.delete = False
        ax.crosses = 'min'
        ax.tickLblPos = 'nextTo'
        ax.majorTickMark = 'out'
        ax.minorTickMark = 'none'
        ax.majorGridlines.spPr = GraphicalProperties(ln=LineProperties(solidFill='E5E7EB'))
        ax.spPr = GraphicalProperties(ln=LineProperties(solidFill='BFBFBF'))
    chart.title = item['name']
    chart.x_axis.scaling.min = 0
    chart.x_axis.scaling.max = group_max
    chart.x_axis.title = 'Code'
    chart.y_axis.title = 'Weight'
    chart.legend.position = 'r'
    chart.width, chart.height = CHART_WIDTH_CM, CHART_HEIGHT_CM
    xref = Reference(ws, min_col=code_start, min_row=DETAIL_HEADER_ROW,
                     max_col=code_start + group_max, max_row=DETAIL_HEADER_ROW)
    for rowinfo in chart_rows:
        values = rowinfo['values']
        if not values:
            continue
        yref = Reference(ws, min_col=code_start, min_row=rowinfo['row'],
                         max_col=code_start + len(values) - 1, max_row=rowinfo['row'])
        ser = Series(yref, xref, title=rowinfo['name'])
        is_mean = rowinfo['is_mean']
        if is_mean:
            color = pal[(rowinfo['group'] - 1) % len(pal)] if compare else mean_hex
            ser.marker = Marker(symbol='none')
            ser.graphicalProperties.line = LineProperties(
                solidFill=color, w=MEAN_WIDTH, prstDash=MEAN_DASH)
            if not compare:
                labels = DataLabelList()
                labels.showVal, labels.showSerName = True, False
                labels.showCatName, labels.showLegendKey = False, False
                labels.numFmt = _fmt(MEAN_DECIMALS)
                labels.position = 't'
                ser.dLbls = labels
        else:
            color = pal[rowinfo['item_index'] % len(pal)]
            ser.marker = Marker(symbol='circle', size=MARKER_SIZE)
            ser.marker.graphicalProperties = GraphicalProperties(
                solidFill=color, ln=LineProperties(solidFill=color))
            ser.graphicalProperties.line = LineProperties(
                solidFill=color, w=LINE_WIDTH,
                prstDash=RAW_DASH[rowinfo['within'] % len(RAW_DASH)])
        ser.smooth = False
        chart.series.append(ser)
    return chart


def _write_detail(wb: Workbook, item: dict, item_index: int, sheet_name: str,
                  pal: Sequence[str], mean_hex: str, show_mean: bool,
                  batch_visible: set[int], compare: bool, group_names) -> None:
    ws = wb.create_sheet(title=sheet_name)
    code_start = DETAIL_COL_GROUP + 1 if compare else DETAIL_COL_GROUP
    width = item['width']
    group_max = max(width - 1, 0)

    ws.cell(DETAIL_HEADER_ROW, DETAIL_COL_SOURCE_INDEX, '原序号')
    ws.cell(DETAIL_HEADER_ROW, DETAIL_COL_NAME, '系列名')
    if compare:
        ws.cell(DETAIL_HEADER_ROW, DETAIL_COL_GROUP, '组')
    for code in range(group_max + 1):
        ws.cell(DETAIL_HEADER_ROW, code_start + code, code)
    bold = Font(name=EXCEL_FONT_FAMILY, bold=True)
    for col in range(1, code_start + group_max + 1):
        ws.cell(DETAIL_HEADER_ROW, col).font = bold
    ws.column_dimensions[get_column_letter(DETAIL_COL_SOURCE_INDEX)].width = INDEX_COL_WIDTH
    ws.column_dimensions[get_column_letter(DETAIL_COL_NAME)].width = NAME_COL_WIDTH
    if compare:
        ws.column_dimensions[get_column_letter(DETAIL_COL_GROUP)].width = GROUP_COL_WIDTH
    for code in range(group_max + 1):
        ws.column_dimensions[get_column_letter(code_start + code)].width = CODE_COL_WIDTH

    raw_visible = [s for s in item['series'] if s['group'] in batch_visible]
    draw_raw = (not compare) and len(raw_visible) <= 4
    mean_rows: list[dict] = []
    if compare:
        for g in (1, 2):
            if g not in batch_visible:
                continue
            mean_rows.append({'name': f'{_gname(group_names, g)} 均值', 'group': g,
                              'values': item['groups'][str(g)]['mean'], 'is_mean': True})
    elif show_mean or len(item['series']) > 4:
        mean_rows.append({'name': f"{item['name']}_Avg", 'group': 1,
                          'values': item['combined']['mean'], 'is_mean': True})

    table_rows: list[dict] = []
    row = DETAIL_FIRST_DATA_ROW
    alt_fill = PatternFill('solid', fgColor=ALT_FILL)
    for i, s in enumerate(raw_visible):
        table_rows.append({'row': row, 'name': s['name'], 'group': s['group'],
                           'values': s['values'], 'is_mean': False, 'within': i,
                           'decimals': s.get('decimals', 5), 'source_label': str(i + 1)})
        row += 1
    for mr in mean_rows:
        mr['row'] = row
        mr['decimals'] = MEAN_DECIMALS
        table_rows.append(mr)
        row += 1

    for info in table_rows:
        is_mean = info['is_mean']
        ws.cell(info['row'], DETAIL_COL_SOURCE_INDEX,
                None if is_mean else info.get('source_label'))
        name_cell = ws.cell(info['row'], DETAIL_COL_NAME, info['name'])
        color = (mean_hex if not compare else
                 pal[(info['group'] - 1) % len(pal)]) if is_mean else pal[item_index % len(pal)]
        name_cell.font = Font(name=EXCEL_FONT_FAMILY, bold=is_mean, color=color)
        if item_index % 2:
            name_cell.fill = alt_fill
        if compare:
            ws.cell(info['row'], DETAIL_COL_GROUP,
                    _gname(group_names, info['group']) if is_mean else info['group'])
        fmt = _fmt(info['decimals'])
        for code, value in enumerate(info['values']):
            if value is None:
                continue
            cell = ws.cell(info['row'], code_start + code, value)
            cell.number_format = fmt
            cell.alignment = Alignment(horizontal='right')

    back = ws.cell(DETAIL_RETURN_ROW, DETAIL_COL_SOURCE_INDEX, '← 返回总览')
    back.hyperlink = _sheet_link(SUMMARY_SHEET)
    back.font = LINK_FONT

    chart_rows = [r for r in table_rows if r['is_mean'] or draw_raw]
    for r in chart_rows:
        r['item_index'] = item_index
    if chart_rows and any(r['values'] for r in chart_rows):
        ws.add_chart(_build_chart(ws, item, chart_rows, code_start, group_max,
                                  compare, pal, mean_hex), CHART_ANCHOR)


def build_workspace_workbook(
    doc: dict, *, palette: Sequence[str],
    visible_items: Sequence[int] | None = None,
    visible_batches: Sequence[int] | None = None,
    show_mean: bool = False, mean_color: str = MEAN_COLOR_DEFAULT,
    group_names: dict | None = None,
) -> bytes:
    """工作区 v2 文档 → xlsx 字节。`palette` 为必填关键字参数。"""
    pal = tuple(_hex(c, DEFAULT_PALETTE[i % len(DEFAULT_PALETTE)])
                for i, c in enumerate(palette)) or DEFAULT_PALETTE
    mean_hex = _hex(mean_color, MEAN_COLOR_DEFAULT)
    items = doc.get('items', [])
    visible = _visible_indexes(items, visible_items)
    batches = {1, 2} if visible_batches is None else {
        g for g in (1, 2) if g in visible_batches}
    compare = _is_compare(doc)

    wb = Workbook()
    ws_summary = wb.active
    ws_summary.title = SUMMARY_SHEET
    visible_pairs = [(i, it) for i, it in enumerate(items) if i in visible]
    names_list = unique_sheet_names([it['name'] for _i, it in visible_pairs])
    names = {i: nm for (i, _it), nm in zip(visible_pairs, names_list)}
    _write_summary(ws_summary, items, visible, names, compare, group_names)
    for idx, it in visible_pairs:
        _write_detail(wb, it, idx, names[idx], pal, mean_hex, show_mean,
                      batches, compare, group_names)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
