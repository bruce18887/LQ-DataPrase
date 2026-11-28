import numpy as np
import pandas as pd

from apps.analysis.services.statistics.helpers import filter_finite, get_serial_column


def coerce_finite_series(df: pd.DataFrame, param: str) -> pd.Series:
    return filter_finite(df[param])


def build_fixed_subgroups(
    df: pd.DataFrame,
    param: str,
    bucket_size: int = 100,
    serial_col: str | None = None,
) -> list[dict]:
    if isinstance(bucket_size, bool) or not isinstance(bucket_size, int) or not 20 <= bucket_size <= 1000:
        raise ValueError('bucket_size must be an integer between 20 and 1000')
    serial_col = serial_col or get_serial_column(df)
    groups = []
    for start in range(0, len(df), bucket_size):
        chunk = df.iloc[start:start + bucket_size]
        values = coerce_finite_series(chunk, param)
        serial_start = serial_end = None
        if serial_col is not None and len(chunk):
            serial_start = chunk[serial_col].iloc[0]
            serial_end = chunk[serial_col].iloc[-1]
            serial_start = None if pd.isna(serial_start) else serial_start.item() if hasattr(serial_start, 'item') else serial_start
            serial_end = None if pd.isna(serial_end) else serial_end.item() if hasattr(serial_end, 'item') else serial_end
        groups.append({
            'bucket_index': start // bucket_size,
            'row_start': int(chunk.index[0]),
            'row_end': int(chunk.index[-1]),
            'serial_start': serial_start,
            'serial_end': serial_end,
            'total_n': int(len(chunk)),
            'valid_n': int(len(values)),
            'values': values.to_numpy(dtype=float),
        })
    return groups
