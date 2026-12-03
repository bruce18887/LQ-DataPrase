"""Wafer map data computation."""

import math

import numpy as np
import pandas as pd

from apps.analysis.services.statistics import (
    compute_wafer_fail_data,
    get_site_column,
    get_serial_column,
    get_bin_column,
    get_columns_with_limits,
    get_1d_from,
    resolve_spec_limits,
)
from apps.analysis.services.statistics.helpers import (
    MIN_UNIQUE_RATIO, coordinate_axes, coordinate_finiteness,
    dedupe_by_coordinate)

# 分区半径比例：必须与前端 WaferMapPanel.buildOption 画的圆环一致
ZONE_DEFS = (('中心区', 1.0 / 3.0), ('中间区', 2.0 / 3.0), ('边缘区', 1.0))


def compute_wafer_geometry(x_vals, y_vals):
    """晶圆外接几何（圆心 / 半径 / die 尺寸），无有效坐标时返回 ``None``。

    晶圆图与分区统计共用此单一来源：两处各算一份会导致画出的环和
    分区归属对不上。
    """
    if not x_vals:
        return None

    center_x = (min(x_vals) + max(x_vals)) / 2
    center_y = (min(y_vals) + max(y_vals)) / 2
    radius = max(max(x_vals) - min(x_vals), max(y_vals) - min(y_vals)) / 2 * 1.08

    unique_x = sorted(set(x_vals))
    die_x = 1
    if len(unique_x) > 1:
        gaps = [abs(unique_x[i + 1] - unique_x[i]) for i in range(len(unique_x) - 1)]
        die_x = min(gaps)

    return {
        'center_x': round(center_x, 2),
        'center_y': round(center_y, 2),
        'radius': round(radius, 2),
        'die_size': round(die_x, 2),
    }


def compute_wafer_zone_stats(xs, ys, fail_flags, wafer):
    """按半径 1/3、2/3 把 die 分到中心/中间/边缘三区并统计良率。

    ``wafer`` 须为 :func:`compute_wafer_geometry` 的结果；``None``（无有效坐标）
    时返回空列表。非有限坐标的行跳过，空区的 ``yield`` 为 ``None``
    而不是 0 —— 前端据此区分「没有 die」与「良率 0%」。
    """
    if not wafer:
        return []

    center_x, center_y, radius = wafer['center_x'], wafer['center_y'], wafer['radius']
    bounds = [radius * ratio for _, ratio in ZONE_DEFS]
    # 每区累计 [pass, total]
    counters = [[0, 0] for _ in ZONE_DEFS]

    for x, y, failed in zip(xs, ys, fail_flags):
        try:
            xf, yf = float(x), float(y)
        except (TypeError, ValueError):
            continue
        if not (math.isfinite(xf) and math.isfinite(yf)):
            continue
        distance = math.hypot(xf - center_x, yf - center_y)
        # 最后一区是兜底档：外接圆之外的角 die 也必须计入，否则分区总数
        # 小于晶圆图 die 总数（悄悄漏数）。
        zone_index = len(bounds) - 1
        for i, upper in enumerate(bounds[:-1]):
            if distance <= upper:
                zone_index = i
                break
        counters[zone_index][1] += 1
        if not failed:
            counters[zone_index][0] += 1

    zones = []
    for (name, _), (pass_count, total) in zip(ZONE_DEFS, counters):
        zones.append({
            'name': name,
            'total': total,
            'pass': pass_count,
            'fail': total - pass_count,
            'yield': (pass_count / total * 100) if total else None,
        })
    return zones


def _str_column(df, col, positions=None):
    """按位取列并逐元素 str 化（NaN→'nan'、bool→'True'/'False'）。

    与历史逐行 ``str(df.loc[idx, col])`` 保持一致；重名列走 get_1d_from
    的「取首列」语义，而不是整行被丢弃。``positions`` 给定时先按位置切片：
    晶圆图只对有效坐标行转串，无效行的标签根本不下发。
    """
    values = get_1d_from(df, col)
    if positions is not None:
        values = values.iloc[positions]
    return values.astype(str).tolist()


def _fail_item_detail(df, metadata, param, idx):
    """一个 fail 测试项的实测值与规格限；无有效值时 value=None（不隐藏行）。"""
    raw = df.at[idx, param]
    try:
        value = float(raw)
        if not math.isfinite(value):
            value = None
    except (TypeError, ValueError):
        value = None
    lower, upper = resolve_spec_limits(metadata, param)
    return {'param': param, 'value': value, 'min': lower, 'max': upper}


def _fail_item_index(df, metadata, fail_cells):
    """按文件列顺序为每个 fail die 取首/末 fail 测试项。

    只遍历 fail_cells 里的 die，不建全量布尔矩阵；Bin 列不算测试项。
    有 Bin 失败但没有测试项失败的行只标 ``only_bin_fail``，不编造首/末。
    """
    if not fail_cells:
        return {}
    params = get_columns_with_limits(df, metadata)
    pos = {p: i for i, p in enumerate(params)}
    bin_col = get_bin_column(df, metadata)
    out = {}
    for idx, cols in fail_cells.items():
        if idx not in df.index:
            continue
        items = [c for c in cols if c != bin_col and c in pos]
        if not items:
            out[idx] = {'only_bin_fail': True}
            continue
        items.sort(key=lambda c: pos[c])
        out[idx] = {
            'fail_first': _fail_item_detail(df, metadata, items[0], idx),
            'fail_last': _fail_item_detail(df, metadata, items[-1], idx),
        }
    return out


def compute_wafer_map_data(df, metadata, param, color_by, x_col, y_col,
                           fail_cells=None, dedupe_min_ratio=MIN_UNIQUE_RATIO):
    """Build wafer-map point list, wafer boundary circle, and die size.

    Returns a dict with ``points``, ``stats`` (from
    :func:`~statistics.compute_wafer_fail_data`) and ``wafer`` info.

    坐标按**整列**取一次（历史上每行做 5–6 次 ``df.loc``，10 万行实测 4.7s）；
    标签列只对有效坐标行 str 化。非有限坐标（NaN / ±inf）在统计之前就用
    ``helpers.coordinate_finiteness``（= ``finite_coordinate_mask`` 的判据本体）
    整行剔除：``inf`` 不是一个 die，留着它既虚增 ``stats.total``、把 Pass/Fail
    分母带上一条假记录，又会进 ``min``/``max`` 把外接圆推成 ±inf（ANALYSIS-1/S1）。

    CP 重测会为同一坐标留下多条记录：入口先按坐标取最新一次，**再**按有限性
    过滤，points / stats / geometry 与标签取值全部基于这最后一次筛的 die，
    ``dedupe`` 原样带回给调用方（它只报去重这一步，混入坐标过滤会让前端
    「N 条重测记录取最新一次」的文案说谎）。

    ``fail_cells`` 可选：给了才为 fail die 计算 ``fail_first`` / ``fail_last``
    （含实测值与 Min/Max），供悬停提示使用；导出等不需要明细的调用方不传。

    ``dedupe_min_ratio`` 原样透传给 :func:`dedupe_by_coordinate` 的占位坐标
    比例闸：默认单图口径；多文件合并（N 片共用同一网格，占比被文件数除小）
    传 ``0.0``，否则真实复测会整表 no-op。
    """
    df, dedupe = dedupe_by_coordinate(
        df, x_col, y_col, min_unique_ratio=dedupe_min_ratio)
    xs, ys = coordinate_axes(df, x_col, y_col)
    valid = coordinate_finiteness(xs, ys)
    df = df.iloc[np.flatnonzero(valid)]
    # 帧重新筛过之后，xs/ys 必须跟着同一个掩码切：此后 xs[i] 与 df.iloc[i]
    # 严格同位，valid_idx 就是行号序列（不再是「整帧里第几个有效行」）。
    xs, ys = xs[valid], ys[valid]
    fail_mask, wafer_stats = compute_wafer_fail_data(df, metadata, param)
    fail_info = _fail_item_index(df, metadata, fail_cells)
    site_col = get_site_column(df)
    # get_serial_column 已内置 PART_ID 回退（STS8200 无 Serial 列）
    serial_col = get_serial_column(df)
    bin_col = get_bin_column(df, metadata)

    # 参数值着色数据源：选中判定参数时逐点取值（与已过滤帧同位，NaN 不下发）。
    # 无论 color_by 都取——着色分支是前端职责，后端只管给数据。
    param_vals = (pd.to_numeric(get_1d_from(df, param), errors='coerce').to_numpy(dtype='float64', copy=False)
                  if param else None)

    valid_idx = np.arange(len(df))
    serial_vals = _str_column(df, serial_col, valid_idx) if serial_col else None
    bin_vals = _str_column(df, bin_col, valid_idx) if bin_col else None
    site_vals = _str_column(df, site_col, valid_idx) if site_col else None
    statuses = np.where(fail_mask.to_numpy(dtype=bool, copy=False), 'Fail', 'Pass')
    site_labels = (['Site ' + s for s in site_vals]
                   if site_vals is not None and color_by == 'site' else None)

    points = []
    for pos, i in enumerate(valid_idx):
        point = {'x': float(xs[i]), 'y': float(ys[i]), 'status': statuses[i]}
        if serial_vals is not None:
            point['serial'] = serial_vals[pos]
        if bin_vals is not None:
            point['bin'] = bin_vals[pos]
        if site_vals is not None:
            point['site'] = site_vals[pos]
            if site_labels is not None:
                point['color_group'] = site_labels[pos]
        if param_vals is not None:
            v = param_vals[i]
            if math.isfinite(v):
                point['value'] = float(v)
        # valid_idx 是**位置**（数组切片用）；fail_info 的键是 DataFrame index。
        # 去重与有限过滤都会留下 index 缺口（1,3 之类），必须用 df.index[i] 对齐。
        label = df.index[i]
        if label in fail_info:
            point.update(fail_info[label])
        points.append(point)

    # xs/ys 已与 df 同步筛过，直接整轴下发给几何计算（inf 进不了 min/max）
    return {
        'points': points,
        'stats': wafer_stats,
        'wafer': compute_wafer_geometry(xs.tolist(), ys.tolist()),
        'dedupe': dedupe,
    }
