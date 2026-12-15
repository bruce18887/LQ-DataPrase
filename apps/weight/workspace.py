# apps/weight/workspace.py
"""工作区编排：字节→格式识别→解析→合并/组统计/flip/质量（spec §3、§5）。"""
from __future__ import annotations

import csv
import hashlib
import io
from dataclasses import dataclass
from typing import Sequence

from openpyxl import load_workbook

from .datalog import datalog_to_source, is_datalog, parse_datalog
from .parser import DECL_RE, WeightError, parse_weight_text, trimtable_to_source
from .signflip import detect_sign_flip, is_reliable_flip
from .source_model import ParsedSource
from .stats import compute_stats, exclude_outlier_chips, item_consistency, missing_patterns
from .units import suggest_unit
from .weight_table import parse_weight_rows

MAX_SOURCES = 10
MAX_ITEMS = 500
MAX_SERIES = 20_000
MAX_VALUES = 2_000_000
MAX_TEXT_BYTES = 20 * 1024 * 1024
MAX_XLSX_BYTES = 50 * 1024 * 1024
MAX_REQUEST_BYTES = 64 * 1024 * 1024


@dataclass(frozen=True)
class SourceRequest:
    id: str
    filename: str
    group: int


def decode_text(data: bytes) -> str:
    for enc in ('utf-8-sig', 'gbk'):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    raise WeightError('weight_bad_encoding')


def _xlsx_rows(data: bytes) -> list[list[str]]:
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception:
        raise WeightError('weight_unsupported_file', reason='xlsx')
    try:
        ws = wb.worksheets[0]
        return [[('' if c is None else str(c)) for c in row]
                for row in ws.iter_rows(values_only=True)]
    finally:
        wb.close()


def _csv_rows(text: str) -> list[list[str]]:
    return [list(r) for r in csv.reader(io.StringIO(text))]


def detect_and_parse(filename: str, data: bytes) -> ParsedSource:
    if filename.lower().endswith('.xlsx'):
        if len(data) > MAX_XLSX_BYTES:
            raise WeightError('weight_workspace_too_large', which='file_bytes',
                              limit=MAX_XLSX_BYTES, actual=len(data), filename=filename)
        rows = _xlsx_rows(data)
        if not any(any(str(c).strip() for c in row) for row in rows):
            raise WeightError('weight_unsupported_file', reason='empty_xlsx')
        if is_datalog(rows):
            return datalog_to_source(parse_datalog(rows))
        return parse_weight_rows(rows)
    if len(data) > MAX_TEXT_BYTES:
        raise WeightError('weight_workspace_too_large', which='file_bytes',
                          limit=MAX_TEXT_BYTES, actual=len(data), filename=filename)
    text = decode_text(data)
    if DECL_RE.search(text):
        return trimtable_to_source(parse_weight_text(text, filename_hint=filename), filename)
    rows = _csv_rows(text)
    if rows and is_datalog(rows):
        return datalog_to_source(parse_datalog(rows))
    return parse_weight_rows(rows)


def _scope_stats(series_values: list[list[float | None]], width: int) -> dict:
    st = compute_stats(series_values, width)
    flip = detect_sign_flip(st['mean'])
    return {'mean': st['mean'], 'stats': st,
            'flip': flip if is_reliable_flip(flip) else None}


def parse_workspace(requests: Sequence[SourceRequest], files: Sequence[bytes],
                    *, exclude_outliers: bool = False) -> dict:
    if len(requests) != len(files):
        raise WeightError('param_required', field='files')
    if not requests:
        raise WeightError('param_required', field='sources')
    if len(requests) > MAX_SOURCES:
        raise WeightError('weight_workspace_too_large', which='sources',
                          limit=MAX_SOURCES, actual=len(requests))
    if any(r.group not in (1, 2) for r in requests):
        raise WeightError('param_required', field='group')
    total_bytes = sum(len(b) for b in files)
    if total_bytes > MAX_REQUEST_BYTES:
        raise WeightError('weight_workspace_too_large', which='request_bytes',
                          limit=MAX_REQUEST_BYTES, actual=total_bytes)

    parsed_sources: list[tuple[SourceRequest, bytes, ParsedSource | None, dict | None]] = []
    for req, data in zip(requests, files):
        try:
            parsed = detect_and_parse(req.filename, data)
        except WeightError as exc:
            parsed_sources.append((req, data, None, {'code': exc.code, 'fields': exc.fields}))
            continue
        except Exception:
            parsed_sources.append((req, data, None, {
                'code': 'weight_unsupported_file', 'fields': {'filename': req.filename}}))
            continue
        parsed_sources.append((req, data, parsed, None))
    ok = [(req, data, parsed) for req, data, parsed, _err in parsed_sources if parsed is not None]
    if not ok:
        first = next(err for _, _, p, err in parsed_sources if err)
        raise WeightError(first['code'], **(first.get('fields') or {}))

    series_total = sum(p.series_count for _, _, p in ok)
    if series_total > MAX_SERIES:
        raise WeightError('weight_workspace_too_large', which='series',
                          limit=MAX_SERIES, actual=series_total)
    values_total = sum(len(s.values) for _, _, p in ok for it in p.items for s in it.series)
    if values_total > MAX_VALUES:
        raise WeightError('weight_workspace_too_large', which='values',
                          limit=MAX_VALUES, actual=values_total)

    merged: dict[str, dict] = {}
    order: list[str] = []
    for req, _data, parsed in ok:
        for src_item in parsed.items:
            rec = merged.get(src_item.name)
            if rec is None:
                rec = {'name': src_item.name, 'width': src_item.width,
                       'unit': src_item.unit or suggest_unit(src_item.name),
                       'flip_hint': src_item.flip_hint, 'series': []}
                merged[src_item.name] = rec
                order.append(src_item.name)
            else:
                rec['width'] = max(rec['width'], src_item.width)
                if not rec['unit'] and src_item.unit:
                    rec['unit'] = src_item.unit
                if rec['flip_hint'] is None and src_item.flip_hint is not None:
                    rec['flip_hint'] = src_item.flip_hint
            used = {s['name'] for s in rec['series']}
            for s in src_item.series:
                name, k = s.name, 2
                while name in used:
                    name = f'{s.name}({k})'
                    k += 1
                used.add(name)
                rec['series'].append({
                    'name': name, 'display': s.display, 'source_id': req.id,
                    'group': req.group, 'values': list(s.values),
                    'decimals': s.decimals})
    if len(order) > MAX_ITEMS:
        raise WeightError('weight_workspace_too_large', which='items',
                          limit=MAX_ITEMS, actual=len(order))

    items_out = []
    for name in order:
        rec = merged[name]
        width, all_series = rec['width'], rec['series']
        excluded: set[str] = set()
        if exclude_outliers and len(all_series) >= 5:
            excluded = exclude_outlier_chips(
                [(s['name'], s['values']) for s in all_series], width)

        def scope(group: int | None) -> dict:
            subset = [s['values'] for s in all_series
                      if (group is None or s['group'] == group) and s['name'] not in excluded]
            return _scope_stats(subset, width)

        items_out.append({
            'name': name, 'width': width, 'unit': rec['unit'],
            'flip_hint': rec['flip_hint'],
            'excluded_chips': sorted(excluded),
            'series': all_series,
            'combined': scope(None),
            'groups': {'1': scope(1), '2': scope(2)},
        })

    sources_out = []
    for req, data, parsed, error in parsed_sources:
        sources_out.append({
            'id': req.id, 'name': req.filename,
            'kind': parsed.kind if parsed else None,
            'group': req.group, 'ok': error is None,
            'hash': hashlib.sha256(data).hexdigest(),
            'error': error,
            'series_count': parsed.series_count if parsed else 0,
            'dut_count': parsed.dut_count if parsed else None,
            'items': [it.name for it in parsed.items] if parsed else [],
            'filtered_values': parsed.filtered_values if parsed else 0,
        })

    missing_cells = sum(
        1 for it in items_out for s in it['series']
        for b in range(it['width'])
        if b >= len(s['values']) or s['values'][b] is None)
    counters = {
        'items': len(items_out),
        'series': series_total,
        'dut': max((s['dut_count'] or 0 for s in sources_out if s['kind'] == 'datalog'),
                   default=0),
        'filtered_values': sum(s['filtered_values'] for s in sources_out),
        'missing_cells': missing_cells,
    }
    return {
        'sources': sources_out,
        'items': items_out,
        'code_max': max(max((it['width'] for it in items_out), default=1) - 1, 0),
        'counters': counters,
        'quality': {
            'item_consistency': item_consistency(
                [{'id': s['id'], 'name': s['name']} for s in sources_out],
                items_out),
            'missing_patterns': missing_patterns(items_out),
        },
    }
