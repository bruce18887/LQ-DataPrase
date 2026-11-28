from apps.analysis.services.statistics.downsample import MAX_POINTS

from .capability import compute_capability_trend
from .control_charts import compute_imr


def build_capability_payload(df, datafile, metadata, param, bucket_size, cpk_thresholds, serial_col=None):
    result = compute_capability_trend(df, metadata, param, bucket_size, cpk_thresholds, serial_col)
    return {
        'file_id': datafile.id,
        'filename': datafile.filename,
        **result,
    }


def build_imr_payload(df, datafile, param, max_points=MAX_POINTS):
    return {
        'file_id': datafile.id,
        'filename': datafile.filename,
        'param': param,
        **compute_imr(df, param, max_points=max_points),
    }
