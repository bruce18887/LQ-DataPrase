import numpy as np
import pandas as pd

from apps.analysis.services.statistics.downsample import MAX_POINTS, uniform_indices
from apps.analysis.services.statistics.helpers import get_serial_column

from .rules import three_sigma_violation


def _row_number(label, fallback: int) -> int:
    if isinstance(label, (int, np.integer)) and not isinstance(label, (bool, np.bool_)):
        return int(label)
    return fallback


def _sampling(total_points: int, returned_points: int) -> dict:
    return {
        'total_points': total_points,
        'returned_points': returned_points,
        'downsampled': returned_points < total_points,
    }


def compute_imr(df: pd.DataFrame, param: str, max_points: int = MAX_POINTS, min_points: int = 20) -> dict:
    serial_col = get_serial_column(df)
    numeric = pd.to_numeric(df[param], errors='coerce').astype(float)
    valid_positions = np.flatnonzero(np.isfinite(numeric.to_numpy()))
    valid = numeric.iloc[valid_positions]
    result = {
        'points': [],
        'moving_ranges': [],
        'limits': None,
        'violations': [],
        'insufficient_data': len(valid) < min_points,
        'sampling': _sampling(len(valid), 0),
    }
    if result['insufficient_data']:
        return result

    points = []
    for source_pos, value in zip(valid_positions, valid):
        serial = df[serial_col].iloc[source_pos] if serial_col is not None else None
        if serial is None or bool(pd.isna(serial)):
            serial = None
        elif hasattr(serial, 'item'):
            serial = serial.item()
        points.append({
            'row_index': _row_number(df.index[source_pos], int(source_pos)),
            'serial': serial,
            'value': float(value),
        })

    moving_ranges = []
    for pos in range(1, len(numeric)):
        prev_val = numeric.iloc[pos - 1]
        curr_val = numeric.iloc[pos]
        if np.isfinite(prev_val) and np.isfinite(curr_val):
            moving_ranges.append({
                'row_index': _row_number(df.index[pos], pos),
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

    keep = set(uniform_indices(len(points), max_points).tolist())
    keep.update(i for i, point in enumerate(points) if point['beyond_i_limit'])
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
        sampling=_sampling(len(points), len(kept_points)),
    )
    return result
