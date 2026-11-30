import numpy as np

from apps.analysis.services.statistics.computations import compute_cpk
from apps.analysis.services.statistics.helpers import get_serial_column
from apps.analysis.services.statistics.limits import resolve_spec_limits
from apps.common.user_settings import DEFAULT_CPK_THRESHOLDS

from .subgroups import build_fixed_subgroups


def _population_mean_std(values):
    """先按最大绝对值缩放，再计算总体均值/标准差（ddof=0）。

    直接对 1e308 量级的常量求 mean 会在累加阶段溢出，平方偏差也会溢出。
    缩放保持同一总体公式，同时把归约操作限制在 [-1, 1]；数学上 mean/std
    不会超过 scale，clip 只吸收浮点归约在边界上的微小越界。
    """
    scale = float(np.max(np.abs(values)))
    if scale == 0.0:
        return 0.0, 0.0
    scaled = values / scale
    scaled_mean = float(np.clip(np.mean(scaled), -1.0, 1.0))
    scaled_std = min(float(np.std(scaled, ddof=0)), 1.0)
    return scaled_mean * scale, scaled_std * scale


def _finite_or_none(value):
    """非有限（溢出 ±inf / NaN）的能力指数归 null；有限负值原样保留。

    Cpk 在均值越出规格时合法为负（lessons 2026-11-29「SPC 图表的静默裁切」），
    这里只拦非有限值，不钳制负数。
    """
    return None if value is None or not np.isfinite(value) else float(value)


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
            mean, std = _population_mean_std(values)
            if not np.isfinite(std) or std <= 0:
                point.update(mean=mean, std=std, cp=None, cpk=None, cp_level='N/A', cpk_level='N/A', below_threshold=False)
            else:
                # Cp/Cpk 对共同尺度不变；先缩放四个有限操作数，避免规格宽度或
                # 3*std 在 1e308 量级溢出成 inf/inf 或伪 0。
                scale = max(abs(mean), abs(std), abs(lsl), abs(usl))
                scaled_std = std / scale
                if scaled_std == 0.0:
                    # 原始 std 有限且 >0；缩放下溢时退回未缩放计算。
                    indices = compute_cpk(
                        mean, std, lsl, usl,
                        **cpk_thresholds.as_kwargs(),
                    )
                else:
                    indices = compute_cpk(
                        mean / scale, scaled_std, lsl / scale, usl / scale,
                        **cpk_thresholds.as_kwargs(),
                    )
                # 未缩放分支仍可能把 cp/cpk 算成 inf：非有限指数不得保留
                # compute_cpk 给出的字母等级，否则前端拿到「null 但 A级」。
                cp = _finite_or_none(indices['cp'])
                cpk = _finite_or_none(indices['cpk'])
                indices['cp'] = cp
                indices['cpk'] = cpk
                if cp is None:
                    indices['cp_level'] = 'N/A'
                    indices['cp_color'] = 'gray'
                if cpk is None:
                    indices['cpk_level'] = 'N/A'
                    indices['cpk_color'] = 'gray'
                point.update(mean=mean, std=std, **indices)
                point['below_threshold'] = cpk is not None and cpk < cpk_thresholds.cpk_b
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
