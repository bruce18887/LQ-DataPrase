# apps/weight/export_csv.py
"""对比 CSV 与 datalog 权重 CSV（spec §7.3 / §7.4）。"""
from __future__ import annotations

from .export_trimtable import fmt_num
from .parser import WeightError


def _num_csv(v) -> str:
    return '' if v is None else fmt_num(v)


def _field(v) -> str:
    s = str(v if v is not None else '')
    return '"' + s.replace('"', '""') + '"' if any(c in s for c in ',"\r\n') else s


def _group_name(group_names: dict, g: int) -> str:
    raw = (group_names or {}).get(g) or (group_names or {}).get(str(g)) or ''
    return str(raw).strip() or f'组{g}'


def build_compare_csv(doc: dict, *, group_names: dict, meta: dict) -> str:
    g1, g2 = _group_name(group_names, 1), _group_name(group_names, 2)
    sources = doc.get('sources', [])
    files1 = [s['name'] for s in sources if s.get('group') == 1 and s.get('ok')]
    files2 = [s['name'] for s in sources if s.get('group') == 2 and s.get('ok')]
    items = doc.get('items', [])
    max_w = max((it['width'] for it in items), default=0)
    head = ['Item', 'Unit', 'Width', _field(f'N_{g1}'), _field(f'N_{g2}'),
            'MaxAbsDiff', 'MeanAbsDiff', 'MaxRelDiffPct(%)']
    for b in range(max_w):
        head += [_field(f'Bit_{b}_{g1}'), _field(f'Bit_{b}_{g2}'), f'Bit_{b}_Diff']
    lines = [
        '# 双批次权重对比',
        f"# 生成时间: {meta.get('generated_at', '')}",
        f"# 工具版本: {meta.get('tool_version', '')}",
        f"# {g1}文件: {' | '.join(files1) or '(无)'}",
        f"# {g2}文件: {' | '.join(files2) or '(无)'}",
        f'# Diff = {g2} − {g1}；空缺表示该 code 无数据，不填 0',
        ','.join(head),
    ]
    for it in items:
        m1 = it['groups']['1']['mean']
        m2 = it['groups']['2']['mean']
        diffs: list[float | None] = []
        abs_sum = 0.0
        max_abs = 0.0
        max_rel = 0.0
        for b in range(it['width']):
            a = m1[b] if b < len(m1) else None
            c = m2[b] if b < len(m2) else None
            if a is None or c is None:
                diffs.append(None)
                continue
            d = c - a
            diffs.append(d)
            ad = abs(d)
            abs_sum += ad
            max_abs = max(max_abs, ad)
            scale = max(abs(a), abs(c))
            if scale > 1e-12:
                max_rel = max(max_rel, ad / scale * 100)
        compared = [d for d in diffs if d is not None]
        if not compared:
            continue
        n1 = sum(1 for s in it['series'] if s['group'] == 1)
        n2 = sum(1 for s in it['series'] if s['group'] == 2)
        row = [_field(it['name']), _field(it.get('unit', '')), str(it['width']),
               str(n1), str(n2), _num_csv(max_abs),
               _num_csv(abs_sum / len(compared)), _num_csv(max_rel)]
        for b in range(max_w):
            if b < it['width']:
                row += [_num_csv(m1[b]), _num_csv(m2[b]), _num_csv(diffs[b])]
            else:
                row += ['', '', '']
        lines.append(','.join(row))
    return '\r\n'.join(lines)


def build_datalog_weight_csv(doc: dict, *, meta: dict) -> str:
    kinds = {s['id']: s.get('kind') for s in doc.get('sources', [])}
    datalog_ids = {sid for sid, kind in kinds.items() if kind == 'datalog'}
    if not datalog_ids:
        raise WeightError('param_required', field='kind')
    lines = []
    for it in doc.get('items', []):
        for s in it['series']:
            if s.get('source_id') not in datalog_ids:
                continue
            cells = [_num_csv(s['values'][b] if b < len(s['values']) else None)
                     for b in range(it['width'])]
            lines.append(','.join([_field(it['name']), *cells]))
    return '\r\n'.join(lines)
