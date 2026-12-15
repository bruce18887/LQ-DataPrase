"""逐 code 统计、IQR 离群剔除、缺失形态与跨源一致性（口径见 spec §5.1）。"""
from __future__ import annotations

from typing import Sequence

INVALID_THRESHOLD = 1e30


def _valid(v) -> bool:
    return v is not None and isinstance(v, (int, float)) and v == v and abs(v) != float('inf')


def compute_stats(series_values: Sequence[Sequence[float | None]], width: int) -> dict:
    n = [0] * width
    sums = [0.0] * width
    sq = [0.0] * width
    mins: list[float | None] = [None] * width
    maxs: list[float | None] = [None] * width
    missing = [0] * width
    for values in series_values:
        for b in range(width):
            v = values[b] if b < len(values) else None
            if not _valid(v):
                missing[b] += 1
                continue
            n[b] += 1
            sums[b] += v
            sq[b] += v * v
            if mins[b] is None or v < mins[b]:
                mins[b] = v
            if maxs[b] is None or v > maxs[b]:
                maxs[b] = v
    mean: list[float | None] = [None] * width
    std: list[float | None] = [None] * width
    for b in range(width):
        if n[b] == 0:
            continue
        m = sums[b] / n[b]
        mean[b] = m
        if n[b] > 1:
            var = max(sq[b] - n[b] * m * m, 0.0) / (n[b] - 1)
            std[b] = var ** 0.5 if var > 0 else 0.0
    return {'n': n, 'mean': mean, 'std': std, 'min': mins, 'max': maxs, 'missing': missing}


def _quantile(sorted_vals: Sequence[float], p: float) -> float:
    idx = (len(sorted_vals) - 1) * p
    lo = int(idx)
    hi = min(lo + 1, len(sorted_vals) - 1)
    if lo == hi:
        return sorted_vals[lo]
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (idx - lo)


def exclude_outlier_chips(
    named_series: Sequence[tuple[str, Sequence[float | None]]],
    width: int,
    max_ratio: float = 0.1,
) -> set[str]:
    """IQR(k=1.5) 逐 code 越界；>30% 有效 code 命中才算整颗离群；上限 10%（至少 1）。"""
    if len(named_series) < 5:
        return set()
    hits: dict[str, int] = {}
    for b in range(width):
        vals = [v[b] for _, v in named_series if b < len(v) and _valid(v[b])]
        if len(vals) < 5:
            continue
        vals.sort()
        q1, q3 = _quantile(vals, 0.25), _quantile(vals, 0.75)
        iqr = q3 - q1
        if iqr <= 0:
            continue
        lo, hi = q1 - 1.5 * iqr, q3 + 1.5 * iqr
        for key, values in named_series:
            v = values[b] if b < len(values) else None
            if _valid(v) and (v < lo or v > hi):
                hits[key] = hits.get(key, 0) + 1
    threshold = width * 0.3
    candidates = [k for k, cnt in sorted(hits.items(), key=lambda kv: -kv[1]) if cnt > threshold]
    cap = max(1, int(len(named_series) * max_ratio))
    return set(candidates[:cap])


def missing_patterns(items: Sequence[dict]) -> list[dict]:
    """按芯片聚合缺失形态；items 是 WorkspaceDoc items 的 dict 结构。"""
    by_chip: dict[tuple[str, str], dict] = {}
    for it in items:
        width = it['width']
        for s in it['series']:
            codes = [b for b in range(width)
                     if b >= len(s['values']) or not _valid(s['values'][b])]
            if not codes:
                continue
            key = (s['source_id'], s['display'])
            rec = by_chip.get(key)
            if rec is None:
                rec = {'chip': s['display'], 'source_id': s['source_id'], 'items': [],
                       'missing_cells': 0, 'full_items': 0, 'partial_items': 0}
                by_chip[key] = rec
            full = len(codes) == width
            rec['items'].append({'name': it['name'], 'codes': codes, 'total': width, 'full': full})
            rec['missing_cells'] += len(codes)
            rec['full_items' if full else 'partial_items'] += 1
    return sorted(by_chip.values(), key=lambda r: (r['source_id'], r['chip']))


def item_consistency(sources: Sequence[dict], items: Sequence[dict]) -> dict:
    per_source = []
    for src in sources:
        present = {it['name'] for it in items for s in it['series']
                   if s.get('source_id') == src['id']}
        missing = [it['name'] for it in items if it['name'] not in present]
        per_source.append({'source_id': src['id'], 'name': src['name'],
                           'count': len(present), 'missing': missing})
    partial = []
    for it in items:
        sids = {s.get('source_id') for s in it['series']}
        if len(sids) < len(sources):
            partial.append({'name': it['name'], 'in_sources': sorted(x for x in sids if x)})
    return {
        'item_count': len(items),
        'inconsistent': any(p['missing'] for p in per_source),
        'per_source': per_source,
        'partial_items': partial,
    }
