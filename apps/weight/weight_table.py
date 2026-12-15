# apps/weight/weight_table.py
"""权重表（CSV/XLSX 行）布局探测与解析（移植参考工程 dataset.js detectLayout/addRows）。"""
from __future__ import annotations

import math
import re

from .parser import LENGTH_LIMIT, WeightError
from .source_model import ParsedSource, SourceItem, SourceSeries
from .stats import INVALID_THRESHOLD
from .units import suggest_unit

ITEM_COL_RE = re.compile(r'^\s*(item|name|名称|测试项|项目)\s*$', re.I)
CHIP_COL_RE = re.compile(
    r'^\s*(pcs\s*#?|pcs#|chip\s*#?|dut|device\s*#?|part|unit\s*#?|serial|sn|t#|t|no\.?|编号|序号|样片|器件)\s*$',
    re.I)
CODE_COL_RE = re.compile(r'^\s*bit[\s_]*(\d+)\s*$', re.I)
NUM_ITEM_RE = re.compile(r'^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$')


def detect_layout(rows: list[list[str]]) -> dict:
    if not rows:
        return {'has_header': False, 'item_idx': 0, 'chip_idx': -1, 'code_cols': []}
    header = [str(h if h is not None else '').strip() for h in rows[0]]
    item_idx = next((i for i, h in enumerate(header)
                     if ITEM_COL_RE.match(h) and not CODE_COL_RE.match(h)), -1)
    chip_idx = next((i for i, h in enumerate(header) if CHIP_COL_RE.match(h)), -1)
    code_cols = []
    for i, h in enumerate(header):
        m = CODE_COL_RE.match(h)
        if m:
            code_cols.append((i, int(m.group(1))))
    if item_idx >= 0 or code_cols or chip_idx >= 0:
        if not code_cols:
            for i, h in enumerate(header):
                if i in (item_idx, chip_idx):
                    continue
                m = re.search(r'(\d+)\s*$', h)
                code_cols.append((i, int(m.group(1)) if m else i))
        code_cols.sort(key=lambda c: c[1])
        return {'has_header': True, 'item_idx': item_idx, 'chip_idx': chip_idx,
                'code_cols': code_cols}
    ncols = max((len(r) for r in rows[:50]), default=0)
    return {'has_header': False, 'item_idx': 0, 'chip_idx': -1,
            'code_cols': [(c, c - 1) for c in range(1, ncols)]}


def parse_weight_rows(rows: list[list[str]], source_index: int = 1) -> ParsedSource:
    layout = detect_layout(rows)
    code_cols = layout['code_cols']
    if not code_cols:
        raise WeightError('weight_unsupported_file', reason='no_code_columns')
    item_idx, chip_idx = layout['item_idx'], layout['chip_idx']
    start = 1 if layout['has_header'] else 0
    items: dict[str, SourceItem] = {}
    filtered = 0
    for r in range(start, len(rows)):
        row = rows[r] or []
        raw_item = (str(row[item_idx]).strip()
                    if 0 <= item_idx < len(row) and row[item_idx] is not None else '')
        if not raw_item or NUM_ITEM_RE.match(raw_item):
            continue
        values: dict[int, float | None] = {}
        last_present = -1
        any_valid = False
        for col, code in code_cols:
            raw = (str(row[col]).strip()
                   if col < len(row) and row[col] is not None else '')
            if raw == '':
                continue
            last_present = max(last_present, code)
            try:
                v = float(raw)
            except ValueError:
                values[code] = None
                filtered += 1
                continue
            if not math.isfinite(v) or abs(v) >= INVALID_THRESHOLD:
                values[code] = None
                filtered += 1
                continue
            values[code] = v
            any_valid = True
        if not any_valid:
            continue
        width = last_present + 1
        if width <= 0:
            continue
        if width > LENGTH_LIMIT:
            raise WeightError('weight_too_large', which='length', limit=LENGTH_LIMIT, actual=width)
        arr: list[float | None] = [None] * width
        for code, v in values.items():
            if 0 <= code < width:
                arr[code] = v
        chip_id = (str(row[chip_idx]).strip()
                   if 0 <= chip_idx < len(row) and row[chip_idx] is not None else '')
        if not chip_id:
            chip_id = f'F{source_index}#{r + 1}'
        item = items.get(raw_item)
        if item is None:
            item = SourceItem(name=raw_item, width=width, unit=suggest_unit(raw_item))
            items[raw_item] = item
        if width > item.width:
            item.width = width
        uid = chip_id
        k = 2
        used = {s.name for s in item.series}
        while uid in used:
            uid = f'{chip_id}({k})'
            k += 1
        item.series.append(SourceSeries(name=uid, display=uid, values=arr))
    if not items:
        raise WeightError('weight_unsupported_file', reason='no_rows')
    item_list = list(items.values())
    for it in item_list:
        for s in it.series:
            if len(s.values) < it.width:
                s.values = s.values + [None] * (it.width - len(s.values))
    return ParsedSource(kind='weight_table', items=item_list,
                        series_count=sum(len(i.series) for i in item_list),
                        dut_count=None, filtered_values=filtered)
