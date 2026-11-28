"""晶圆图 Summary xlsx 构建（Django-free —— jobs worker 会在无 django.setup() 的子进程里导入）。

版式对齐用户样例 `BN281R3CYCAA_..._Summary.xlsx`：
* 第一页 `Summary`：设备/批次/片数 + 每片一行（Total/Pass/Fail/Yield + BIN n 计数与占比）；
* 每片一页 `<序号>.<WaferID>`：第 1 行 C 列写 `X`、第 2 行从 C 列起 X 降序、第 3 行起
  B 列 Y 降序，格内写 BIN 号；Pass 绿 `00FF00` / Fail 红 `FF0000` / `M` 黄 `FFFF00` /
  `S` 粉 `FF99CC`，空格 = 晶圆外。冻结 C3、缩放 25%。

记录由 worker 侧 `compute_wafer_map_data` 产出；这里只做排版，不解析文件、不读 DB。
"""

import re

import excelize

from .excelize_helpers import save_excelize
from .fonts import EXCEL_FONT_FAMILY as _FONT

COLOR_PASS = '00FF00'
COLOR_FAIL = 'FF0000'
COLOR_MISSING = 'FFFF00'
COLOR_SKIP = 'FF99CC'

GRID_FONT_SIZE = 9
SUMMARY_FONT_SIZE = 11
# 与样例一致：网格页全列同宽（样例 raw XML 为 min=1 max=163 width=2.875）。
# 原先 13 字符宽 ÷ 22.5pt 行高会把 die 拉成扁横条。
GRID_COL_WIDTH = 2.875
GRID_ROW_HEIGHT = 22.5

_INVALID_SHEET_CHARS = re.compile(r'[\[\]:*?/\\]')


def _sheet_name(index: int, wafer_id: str, used: set) -> str:
    """`<3 位序号>.<WaferID>`，压到 Excel 的 31 字符上限并去重。"""
    base = _INVALID_SHEET_CHARS.sub('_', str(wafer_id))[:27]
    name = f'{index:03d}.{base}'[:31] if base else f'{index:03d}'
    candidate, n = name, 2
    while candidate in used:
        suffix = f'_{n}'
        candidate = name[:31 - len(suffix)] + suffix
        n += 1
    used.add(candidate)
    return candidate


def _bin_value(p):
    """格内值：有 Bin 写 Bin（数字能转就写数字），否则 P/F。"""
    b = p.get('bin')
    if b is None or str(b).strip() == '':
        return 'P' if p.get('status') == 'Pass' else 'F'
    text = str(b).strip()
    try:
        fv = float(text)
    except (TypeError, ValueError):
        return text
    return int(fv) if fv.is_integer() else fv


def _bin_key(p):
    """Summary 的 BIN n 列只数整数 Bin；M/S 之类文本不进列。"""
    b = p.get('bin')
    if b is None:
        return None
    try:
        fv = float(str(b).strip())
    except (TypeError, ValueError):
        return None
    return int(fv) if fv.is_integer() else None


def _fill_color(p) -> str:
    b = '' if p.get('bin') is None else str(p.get('bin')).strip().upper()
    if b == 'M':
        return COLOR_MISSING
    if b == 'S':
        return COLOR_SKIP
    return COLOR_PASS if p.get('status') == 'Pass' else COLOR_FAIL


def _grid_layout(points):
    """X 降序 / Y 降序（与样例一致），并建 (x,y) → point 索引。"""
    xs = sorted({p['x'] for p in points}, reverse=True)
    ys = sorted({p['y'] for p in points}, reverse=True)
    cells = {}
    for p in points:
        cells[(p['x'], p['y'])] = p
    return xs, ys, cells


def _style(f, *, color=None, bold=False, size=GRID_FONT_SIZE, num_fmt=None):
    kwargs = {
        'font': excelize.Font(bold=bold, size=float(size), family=_FONT),
        'alignment': excelize.Alignment(horizontal='center', vertical='center'),
    }
    if color:
        kwargs['fill'] = excelize.Fill(type='pattern', color=[color], pattern=1)
    if num_fmt:
        kwargs['custom_num_fmt'] = num_fmt
    return f.new_style(excelize.Style(**kwargs))


def _write_summary(f, records, styles):
    sheet = 'Summary'
    f.set_cell_value(sheet, 'A1', 'LQ-DataPrase Wafer Map Summary')
    f.set_cell_style(sheet, 'A1', 'A1', styles['title'])

    devices = {r.get('device_name') for r in records if r.get('device_name')}
    lots = {r.get('lot_id') for r in records if r.get('lot_id')}
    meta_rows = [
        ('Device Name:', 'Multiple' if len(devices) > 1 else (next(iter(devices), '-'))),
        ('Lot NO:', 'Multiple' if len(lots) > 1 else (next(iter(lots), '-'))),
        ('Wafer Size:', '-'),
        ('Total Wafers:', f'{len(records)} pcs'),
    ]
    for i, (label, value) in enumerate(meta_rows, 4):
        f.set_cell_value(sheet, f'A{i}', label)
        f.set_cell_value(sheet, f'B{i}', value)

    max_bin = max((max([k for k in (_bin_key(p) for p in r['points']) if k is not None],
                       default=0) for r in records), default=0)
    headers = ['Wafer ID', 'Total', 'Pass', 'Fail', 'Yield'] + [
        f'BIN {i}' for i in range(1, max(int(max_bin), 1) + 1)]
    header_row = 9
    for c, title in enumerate(headers, 1):
        cell = excelize.coordinates_to_cell_name(c, header_row, False)
        f.set_cell_value(sheet, cell, title)
        f.set_cell_style(sheet, cell, cell, styles['summary_header'])

    for i, r in enumerate(records, header_row + 1):
        stats = r.get('stats') or {}
        total = int(stats.get('total') or len(r['points']))
        counts = {}
        for p in r['points']:
            k = _bin_key(p)
            if k is not None:
                counts[k] = counts.get(k, 0) + 1
        f.set_cell_value(sheet, f'A{i}', r['wafer_id'])
        f.set_cell_value(sheet, f'B{i}', total)
        f.set_cell_value(sheet, f'C{i}', int(stats.get('pass_count') or 0))
        f.set_cell_value(sheet, f'D{i}', int(stats.get('fail_count') or 0))
        f.set_cell_value(sheet, f'E{i}', (stats.get('yield_pct') or 0) / 100)
        f.set_cell_style(sheet, f'E{i}', f'E{i}', styles['summary_pct'])
        for bin_no in range(1, len(headers) - 4):
            count = counts.get(bin_no, 0)
            pct = (count * 100 / total) if total else 0.0
            cell = excelize.coordinates_to_cell_name(5 + bin_no, i, False)
            f.set_cell_value(sheet, cell, f'{count} ({pct:.2f})%')
    f.set_col_width(sheet, 'A', 'A', 22)


def _write_grid(f, sheet, points, styles, on_cells):
    xs, ys, cells = _grid_layout(points)
    f.set_cell_value(sheet, 'C1', 'X')
    f.set_cell_style(sheet, 'C1', 'C1', styles['grid_header'])
    last_col = excelize.column_number_to_name(2 + len(xs)) if xs else 'A'
    f.set_col_width(sheet, 'A', last_col, GRID_COL_WIDTH)
    for c, x in enumerate(xs, 3):
        cell = excelize.coordinates_to_cell_name(c, 2, False)
        f.set_cell_value(sheet, cell, x)
        f.set_cell_style(sheet, cell, cell, styles['grid_header'])
    for r, y in enumerate(ys, 3):
        f.set_row_height(sheet, r, GRID_ROW_HEIGHT)
        cell = excelize.coordinates_to_cell_name(2, r, False)
        f.set_cell_value(sheet, cell, y)
        f.set_cell_style(sheet, cell, cell, styles['grid_header'])
        for c, x in enumerate(xs, 3):
            p = cells.get((x, y))
            if p is None:
                continue
            cell = excelize.coordinates_to_cell_name(c, r, False)
            f.set_cell_value(sheet, cell, _bin_value(p))
            f.set_cell_style(sheet, cell, cell, styles[_fill_color(p)])
        on_cells(len(xs))
    f.set_row_height(sheet, 1, GRID_ROW_HEIGHT)
    f.set_row_height(sheet, 2, GRID_ROW_HEIGHT)
    f.set_panes(sheet, excelize.Panes(
        freeze=True, x_split=2, y_split=2, top_left_cell='C3'))
    f.set_sheet_view(sheet, 0, excelize.ViewOptions(zoom_scale=25))


def build_wafer_map_workbook(records, progress_cb=None) -> bytes:
    """`records` 见模块头；`progress_cb(done, total)` 按已写格数回报（可缺省）。"""
    f = excelize.new_file()
    f.set_sheet_name(f.get_sheet_list()[0], 'Summary')

    styles = {
        'title': _style(f, bold=True, size=SUMMARY_FONT_SIZE),
        'summary_header': _style(f, bold=True, size=SUMMARY_FONT_SIZE),
        'summary_pct': _style(f, size=SUMMARY_FONT_SIZE, num_fmt='0.00%'),
        'grid_header': _style(f),
        COLOR_PASS: _style(f, color=COLOR_PASS),
        COLOR_FAIL: _style(f, color=COLOR_FAIL),
        COLOR_MISSING: _style(f, color=COLOR_MISSING),
        COLOR_SKIP: _style(f, color=COLOR_SKIP),
    }
    _write_summary(f, records, styles)

    total_cells = 0
    for r in records:
        xs, ys, _cells = _grid_layout(r['points'])
        total_cells += max(1, len(xs) * len(ys))
    done_cells = 0

    def on_cells(n):
        nonlocal done_cells
        done_cells += n
        if progress_cb:
            progress_cb(min(done_cells, total_cells), total_cells)

    used = {'Summary'}
    for index, r in enumerate(records, 1):
        sheet = _sheet_name(index, r['wafer_id'], used)
        f.new_sheet(sheet)
        _write_grid(f, sheet, r['points'], styles, on_cells)

    if progress_cb and done_cells < total_cells:
        progress_cb(total_cells, total_cells)
    return save_excelize(f)
