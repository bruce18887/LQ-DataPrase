import numpy as np
import pandas as pd

from apps.analysis.services.statistics.downsample import MAX_POINTS, uniform_indices
from apps.analysis.services.statistics.helpers import get_serial_column

from .rules import three_sigma_violation
from .subgroups import coerce_finite_series


def compute_imr(df: pd.DataFrame, param: str, max_points: int = MAX_POINTS, min_points: int = 20) -> dict:
    serial_col = get_serial_column(df)
    valid = coerce_finite_series(df, param)
    result = {
        'points': [],
        'moving_ranges': [],
        'limits': None,
        'violations': [],
        'insufficient_data': len(valid) < min_points,
        'sampling': {'total_points': int(len(valid)), 'returned_points': 0, 'downsampled': False},
    }
    if result['insufficient_data']:
        return result

    points = []
    for idx, value in valid.items():
        serial = df.loc[idx, serial_col] if serial_col is not None else None
        if serial is None or bool(pd.isna(serial)):
            serial = None
        elif hasattr(serial, 'item'):
            serial = serial.item()
        points.append({'row_index': int(idx), 'serial': serial, 'value': float(value)})

    moving_ranges = []
    numeric = pd.to_numeric(df[param], errors='coerce').astype(float)
    for pos in range(1, len(numeric)):
        prev_val = numeric.iloc[pos - 1]
        curr_val = numeric.iloc[pos]
        if np.isfinite(prev_val) and np.isfinite(curr_val):
            moving_ranges.append({
                'row_index': int(df.index[pos]),
                'value': abs(float(curr_val - prev_val)),
            })

    if not moving_ranges:
        result['insufficient_data'] = True
        return result

    mean = float(valid.mean())
    mr_bar = float(np.mean([p['value'] for p in moving_ranges]))
    sigma_hat = mr_bar / 1.128
    limits = {
        'mr_bar': mr_bar,
        'i_cl': mean,
        'i_ucl': mean + 3 * sigma_hat,
        'i_lcl': mean - 3 * sigma_hat,
        'mr_cl': mr_bar,
        'mr_ucl': 3.267 * mr_bar,
        'mr_lcl': 0.0,
        'sigma_hat': sigma_hat,
    }
    result['limits'] = limits

    violations = []
    for point in points:
        reason = three_sigma_violation(point['value'], limits['i_lcl'], limits['i_ucl'])
        point['beyond_i_limit'] = reason is not None
        if reason:
            violations.append({'kind': 'I', 'row_index': point['row_index'], 'reason': reason, 'value': point['value']})
    for point in moving_ranges:
        reason = three_sigma_violation(point['value'], limits['mr_lcl'], limits['mr_ucl'])
        point['beyond_mr_limit'] = reason is not None
        if reason:
            violations.append({'kind': 'MR', 'row_index': point['row_index'], 'reason': reason, 'value': point['value']})

    index_to_pos = {p['row_index']: i for i, p in enumerate(points)}
    keep = set(uniform_indices(len(points), max_points).tolist())
    keep.update(index_to_pos[v['row_index']] for v in violations if v['kind'] == 'I')
    keep.add(0)
    keep.add(len(points) - 1)
    kept_points = [points[i] for i in sorted(keep)]

    mr_keep = set(uniform_indices(len(moving_ranges), max_points).tolist())
    mr_keep.update(i for i, p in enumerate(moving_ranges) if p['beyond_mr_limit'])
    if moving_ranges:
        mr_keep.add(0)
        mr_keep.add(len(moving_ranges) - 1)
    kept_mr = [moving_ranges[i] for i in sorted(mr_keep)]

    result.update(
        points=kept_points,
        moving_ranges=kept_mr,
        violations=violations,
        sampling={
            'total_points': len(points),
            'returned_points': len(kept_points),
            'downsampled': len(kept_points) < len(points),
        },
    )
    return result
