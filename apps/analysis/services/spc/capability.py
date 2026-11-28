import numpy as np

from apps.analysis.services.statistics.computations import compute_cpk
from apps.analysis.services.statistics.helpers import get_serial_column
from apps.analysis.services.statistics.limits import resolve_spec_limits
from apps.common.user_settings import DEFAULT_CPK_THRESHOLDS

from .subgroups import build_fixed_subgroups


def compute_capability_trend(
    df,
    metadata,
    param,
    bucket_size=100,
    cpk_thresholds=DEFAULT_CPK_THRESHOLDS,
    serial_col=None,
):
    lsl, usl = resolve_spec_limits(metadata, param)
    spec_valid = (
        lsl is not None and usl is not None
        and np.isfinite(lsl) and np.isfinite(usl) and lsl < usl
    )
    meta = {
        'param': param,
        'lsl': lsl if spec_valid else None,
        'usl': usl if spec_valid else None,
        'bucket_size': bucket_size,
        'cpk_a': cpk_thresholds.cpk_a,
        'cpk_b': cpk_thresholds.cpk_b,
        'cpk_c': cpk_thresholds.cpk_c,
        'spec_valid': spec_valid,
        'formula_note': '现行总体 σ 口径（ddof=0）',
    }
    if not spec_valid:
        return {'meta': meta, 'points': [], 'summary': {'total_rows': len(df), 'valid_values': 0, 'bucket_count': 0}}

    serial_col = serial_col or get_serial_column(df)
    groups = build_fixed_subgroups(df, param, bucket_size, serial_col)
    points = []
    for group in groups:
        values = group['values']
        point = {k: v for k, v in group.items() if k != 'values'}
        point['is_tail'] = group['is_tail']
        if len(values) < 2:
            point.update(mean=None, std=None, cp=None, cpk=None, cp_level='N/A', cpk_level='N/A', below_threshold=False)
        else:
            mean = float(np.mean(values))
            std = float(np.std(values, ddof=0))
            if not np.isfinite(std) or std <= 0:
                point.update(mean=mean, std=std, cp=None, cpk=None, cp_level='N/A', cpk_level='N/A', below_threshold=False)
            else:
                indices = compute_cpk(mean, std, lsl, usl, **cpk_thresholds.as_kwargs())
                point.update(mean=mean, std=std, **indices)
                point['below_threshold'] = point['cpk'] < cpk_thresholds.cpk_b
        points.append(point)

    return {
        'meta': meta,
        'points': points,
        'summary': {
            'total_rows': int(len(df)),
            'valid_values': int(sum(p['valid_n'] for p in points)),
            'bucket_count': len(points),
        },
    }
