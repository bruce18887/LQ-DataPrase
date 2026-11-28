import numpy as np
import pandas as pd

from apps.analysis.services.statistics.downsample import MAX_POINTS, uniform_indices
from apps.analysis.services.statistics.helpers import get_serial_column

from .rules import three_sigma_violation


def _row_numbers(df: pd.DataFrame) -> list[int]:
    if df.index.is_unique and all(
        isinstance(label, (int, np.integer))
        and not isinstance(label, (bool, np.bool_))
        and label >= 0
        for label in df.index
    ):
        return [int(label) for label in df.index]
    return list(range(len(df)))


def _serial_at(df: pd.DataFrame, serial_col, source_pos: int):
    if serial_col is None:
        return None
    serial = df[serial_col].iloc[source_pos]
    if serial is None or bool(pd.isna(serial)):
        return None
    return serial.item() if hasattr(serial, 'item') else serial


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

    row_numbers = _row_numbers(df)
    points = []
    for source_pos, value in zip(valid_positions, valid):
        points.append({
            'row_index': row_numbers[source_pos],
            'serial': _serial_at(df, serial_col, int(source_pos)),
            'value': float(value),
        })

    moving_ranges = []
    mr_source_positions = []
    with np.errstate(over='ignore', invalid='ignore'):
        for pos in range(1, len(numeric)):
            prev_val = numeric.iloc[pos - 1]
            curr_val = numeric.iloc[pos]
            if np.isfinite(prev_val) and np.isfinite(curr_val):
                moving_ranges.append({
                    'row_index': row_numbers[pos],
                    'value': abs(float(curr_val - prev_val)),
                })
                mr_source_positions.append(pos)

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
    if not all(np.isfinite(value) for value in limits.values()):
        result['insufficient_data'] = True
        return result
    result['limits'] = limits

    violations = []
    for point in points:
        reason = three_sigma_violation(point['value'], limits['i_lcl'], limits['i_ucl'])
        point['beyond_i_limit'] = reason is not None
        if reason:
            violations.append({
                'kind': 'I', 'row_index': point['row_index'], 'serial': point['serial'],
                'reason': reason, 'value': point['value'],
            })
    for source_pos, point in zip(mr_source_positions, moving_ranges):
        reason = three_sigma_violation(point['value'], limits['mr_lcl'], limits['mr_ucl'])
        point['beyond_mr_limit'] = reason is not None
        if reason:
            violations.append({
                'kind': 'MR', 'row_index': point['row_index'],
                'serial': _serial_at(df, serial_col, source_pos),
                'reason': reason, 'value': point['value'],
            })

    keep = set(uniform_indices(len(points), max_points).tolist())
    keep.update(i for i, point in enumerate(points) if point['beyond_i_limit'])
    keep.add(0)
    keep.add(len(points) - 1)
    kept_points = [points[i] for i in sorted(keep)]

    mr_keep = set(uniform_indices(len(moving_ranges), max_points).tolist())
    mr_keep.update(i for i, p in enumerate(moving_ranges) if p['beyond_mr_limit'])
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
