import numpy as np
import pandas as pd

from apps.analysis.services.statistics.downsample import MAX_POINTS, uniform_indices
from apps.analysis.services.statistics.helpers import get_serial_column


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
    values = numeric.to_numpy(dtype=float, copy=False)
    finite_mask = np.isfinite(values)
    valid_positions = np.flatnonzero(finite_mask)
    valid_values = values[valid_positions]
    result = {
        'points': [],
        'moving_ranges': [],
        'limits': None,
        'violations': [],
        'insufficient_data': len(valid_values) < min_points or len(valid_values) == 0,
        'sampling': _sampling(len(valid_values), 0),
    }
    if result['insufficient_data']:
        return result

    # MR 只连接源帧中相邻的有效行；过滤后的索引 gap 不参与断点判断，
    # 而 NaN/±inf/非数值行仍会断开 MR。全量统计与异常判定均先于采样。
    adjacent_valid = finite_mask[:-1] & finite_mask[1:]
    mr_source_positions = np.flatnonzero(adjacent_valid) + 1
    with np.errstate(over='ignore', invalid='ignore'):
        moving_range_values = np.abs(
            values[mr_source_positions] - values[mr_source_positions - 1]
        )
        if len(moving_range_values) == 0:
            result['insufficient_data'] = True
            return result
        mean = float(np.mean(valid_values))
        mr_bar = float(np.mean(moving_range_values))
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

    i_above = valid_values > limits['i_ucl']
    i_below = valid_values < limits['i_lcl']
    i_violation_mask = i_above | i_below
    mr_above = moving_range_values > limits['mr_ucl']
    mr_below = moving_range_values < limits['mr_lcl']
    mr_violation_mask = mr_above | mr_below
    row_numbers = _row_numbers(df)
    violations = []
    for valid_pos in np.flatnonzero(i_violation_mask):
        source_pos = int(valid_positions[valid_pos])
        violations.append({
            'kind': 'I',
            'row_index': row_numbers[source_pos],
            'serial': _serial_at(df, serial_col, source_pos),
            'reason': 'above_ucl' if i_above[valid_pos] else 'below_lcl',
            'value': float(valid_values[valid_pos]),
        })
    for mr_pos in np.flatnonzero(mr_violation_mask):
        source_pos = int(mr_source_positions[mr_pos])
        violations.append({
            'kind': 'MR',
            'row_index': row_numbers[source_pos],
            'serial': _serial_at(df, serial_col, source_pos),
            'reason': 'above_ucl' if mr_above[mr_pos] else 'below_lcl',
            'value': float(moving_range_values[mr_pos]),
        })

    # uniform_indices 对正数上限严格返回 <= max_points 个升序去重索引，
    # 并在下采样时包含首尾。异常只完整进入 violations，不再放大折线响应。
    points = []
    for valid_pos in uniform_indices(len(valid_values), max_points):
        source_pos = int(valid_positions[valid_pos])
        points.append({
            'row_index': row_numbers[source_pos],
            'serial': _serial_at(df, serial_col, source_pos),
            'value': float(valid_values[valid_pos]),
            'beyond_i_limit': bool(i_violation_mask[valid_pos]),
        })
    moving_ranges = []
    for mr_pos in uniform_indices(len(moving_range_values), max_points):
        source_pos = int(mr_source_positions[mr_pos])
        moving_ranges.append({
            'row_index': row_numbers[source_pos],
            'value': float(moving_range_values[mr_pos]),
            'beyond_mr_limit': bool(mr_violation_mask[mr_pos]),
        })

    result.update(
        points=points,
        moving_ranges=moving_ranges,
        violations=violations,
        sampling=_sampling(len(valid_values), len(points)),
    )
    return result
