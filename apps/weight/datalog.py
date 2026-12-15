# apps/weight/datalog.py
"""ATE datalog 解析与权重换算（移植参考工程 datalog.js，规则顺序即优先级）。"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass

from .parser import LENGTH_LIMIT, WeightError
from .source_model import ParsedSource, SourceItem, SourceSeries
from .stats import INVALID_THRESHOLD
from .units import suggest_unit

HEADER_KEYS = ('Serial_No', 'Dut_No', 'Site_No')
META_ROW_RE = re.compile(r'^(Unit|Units|Min|Max|Typ|Type|Limit)$', re.I)
META_KEYS = ('Serial_No', 'Part_No', 'Dut_No', 'Site_No', 'Dut_Pass', 'SW_Bin', 'Test_Time')
_TRIM_PREFIX_RE = re.compile(r'^(BG|OSC|Ibias|Ivin|Izero|VTSNS|Vcs|Iocp|IMON)\b', re.I)
_SUFFIX_RE = re.compile(r'^(.*?)([0-9]+)$')


@dataclass(frozen=True)
class DatalogGroup:
    name: str
    width: int
    bits: int
    cols: tuple[tuple[int, int], ...]   # (col_index, code) 按 code 升序
    base_col: int
    naming: str                          # 'bin' | 'dec0' | 'dec1'


@dataclass(frozen=True)
class DatalogParsed:
    header_index: int
    header: tuple[str, ...]
    groups: tuple[DatalogGroup, ...]
    data_rows: tuple[tuple[int, tuple[str, ...]], ...]
    idx: dict[str, int]


def _cells(row) -> set[str]:
    return {str(h or '').strip() for h in row}


def is_datalog(rows) -> bool:
    if not isinstance(rows, list):
        return False
    seen_data = False
    for row in rows:
        if not row:
            continue
        first = str(row[0] or '').strip()
        if re.match(r'^\[Data\]', first, re.I):
            seen_data = True
            continue
        if seen_data and any(k in _cells(row) for k in HEADER_KEYS):
            return True
    return False


def find_header_row(rows) -> int:
    for i, row in enumerate(rows):
        cells = _cells(row or [])
        if 'Serial_No' in cells or {'Dut_No', 'Site_No'} <= cells:
            return i
    return -1


def _contiguous_from_zero(codes) -> bool:
    s = set(codes)
    return 0 in s and all(k in s for k in range(len(s)))


def _looks_like_trim(prefix: str, header) -> bool:
    if re.search(r'trim', prefix, re.I):
        return True
    if _TRIM_PREFIX_RE.match(prefix):
        return True
    pre = prefix.lower()
    for h in header:
        low = str(h or '').strip().lower()
        if low.startswith(pre) and re.match(r'^[\s_]*trim', low[len(pre):]):
            return True
    return False


def discover_trim_groups(header) -> list[DatalogGroup]:
    buckets: dict[str, list[dict]] = {}
    for col, raw in enumerate(header):
        name = str(raw or '').strip()
        m = _SUFFIX_RE.match(name)
        if not m:
            continue
        prefix = re.sub(r'[\s_]+$', '', m.group(1))
        if not prefix:
            continue
        suffix = m.group(2)
        buckets.setdefault(prefix, []).append({
            'col': col, 'suffix': suffix,
            'bin': int(suffix, 2) if re.fullmatch(r'[01]+', suffix) else -1,
            'dec': int(suffix, 10),
        })

    groups: list[DatalogGroup] = []
    for prefix, entries in buckets.items():
        cands = []
        bin_cols = [e for e in entries if e['bin'] >= 0]
        if (len(bin_cols) >= 2 and _contiguous_from_zero(e['bin'] for e in bin_cols)
                and (len(bin_cols) & (len(bin_cols) - 1)) == 0):
            cands.append((3, [(e['col'], e['bin']) for e in bin_cols], 'bin'))
        if len(entries) >= 2 and _contiguous_from_zero(e['dec'] for e in entries):
            cands.append((2, [(e['col'], e['dec']) for e in entries], 'dec0'))
        if (len(entries) >= 2 and _looks_like_trim(prefix, header)
                and _contiguous_from_zero(e['dec'] - 1 for e in entries)):
            cands.append((1, [(e['col'], e['dec'] - 1) for e in entries], 'dec1'))
        if not cands:
            continue
        cands.sort(key=lambda c: (-len(c[1]), -c[0]))
        _, pairs, naming = cands[0]
        by_code: dict[int, int] = {}
        for col, code in pairs:
            by_code.setdefault(code, col)
        cols = tuple(sorted(by_code.items(), key=lambda kv: kv[0]))  # (code, col)
        if len(cols) < 2:
            continue
        width = len(cols)
        bits = width.bit_length() - 1 if (width & (width - 1)) == 0 else math.ceil(math.log2(width))
        if width > LENGTH_LIMIT:
            raise WeightError('weight_too_large', which='length', limit=LENGTH_LIMIT, actual=width)
        ordered = tuple((col, code) for code, col in cols)
        groups.append(DatalogGroup(
            name=prefix, width=width, bits=bits, cols=ordered,
            base_col=by_code[0], naming=naming))
    groups.sort(key=lambda g: g.name.lower())
    return groups


def _find_data_rows(rows, header_index: int):
    out = []
    for r in range(header_index + 1, len(rows)):
        row = rows[r] or []
        if len(row) > 1 and META_ROW_RE.match(str(row[1] or '').strip()):
            continue
        if not re.fullmatch(r'\d+', str(row[0] if row else '').strip()):
            continue
        out.append((r, tuple(str(c) if c is not None else '' for c in row)))
    return tuple(out)


def _cell(row, col: int) -> float | None:
    raw = str(row[col] if col < len(row) else '').strip()
    if raw == '':
        return None
    try:
        v = float(raw)
    except ValueError:
        return None
    if not math.isfinite(v) or abs(v) >= INVALID_THRESHOLD:
        return None
    return v


def parse_datalog(rows) -> DatalogParsed:
    header_index = find_header_row(rows)
    if header_index < 0:
        raise WeightError('weight_datalog_no_header')
    header = tuple(str(h or '').strip() for h in (rows[header_index] or []))
    groups = discover_trim_groups(header)
    if not groups:
        raise WeightError('weight_no_trim_groups')
    idx = {key: (header.index(key) if key in header else -1) for key in META_KEYS}
    return DatalogParsed(header_index, header, tuple(groups),
                         _find_data_rows(rows, header_index), idx)


def _meta(row, idx, key: str) -> str:
    col = idx.get(key, -1)
    return str(row[col]).strip() if 0 <= col < len(row) else ''


def datalog_to_source(parsed: DatalogParsed, source_index: int = 1) -> ParsedSource:
    items = {g.name: SourceItem(name=g.name, width=g.width, unit=suggest_unit(g.name))
             for g in parsed.groups}
    filtered = 0
    for row_index, row in parsed.data_rows:
        for g in parsed.groups:
            item = items[g.name]
            base = _cell(row, g.base_col)
            values: list[float | None] = [None] * g.width
            for col, code in g.cols:
                v = _cell(row, col)
                if base is None or v is None:
                    filtered += 1
                    continue
                values[code] = v - base
            site, dut = _meta(row, parsed.idx, 'Site_No'), _meta(row, parsed.idx, 'Dut_No')
            chip = f'S{site or "?"}-D{dut or "?"}' if (site or dut) else f'R{row_index + 1}'
            uid = chip
            k = 2
            used = {s.name for s in item.series}
            while uid in used:
                uid = f'{chip}({k})'
                k += 1
            item.series.append(SourceSeries(name=uid, display=uid, values=values, meta={
                'site': site, 'dut': dut,
                'serial': _meta(row, parsed.idx, 'Serial_No'),
                'pass': _meta(row, parsed.idx, 'Dut_Pass'),
                'bin': _meta(row, parsed.idx, 'SW_Bin'),
                'test_time': _meta(row, parsed.idx, 'Test_Time'),
            }))
    item_list = [items[g.name] for g in parsed.groups]
    return ParsedSource(
        kind='datalog', items=item_list,
        series_count=sum(len(i.series) for i in item_list),
        dut_count=len(parsed.data_rows), filtered_values=filtered)
