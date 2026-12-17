"""Correlation scatter computation."""

import numpy as np
import pandas as pd

from apps.analysis.services.statistics import (
    get_1d_from,
    get_site_column,
    compute_range_statistics,
    site_sort_key,
)
from apps.analysis.services.statistics.distributions import t_sf
from apps.analysis.services.statistics.helpers import (
    coordinate_axes,
    coordinate_finiteness,
    dedupe_by_coordinate,
)
from apps.analysis.services.statistics.outliers import detect_outliers_iqr
from apps.analysis.services.statistics.downsample import (
    bucket_minmax_indices,
    DOWN_SAMPLE_THRESHOLD,
)


def _axis_meta(stats: dict) -> dict:
    """单轴 meta：单位 + RDL 规格限。

    缺失侧为 None（前端不画该侧线/注记显示无限制）；round(_, 6) 与直方图
    ``lower_limit``/``upper_limit`` 同口径。
    """
    lower, upper = stats['rdl'][0], stats['rdl'][1]
    return {
        'unit': stats.get('unit') or '',
        'lower_limit': round(lower, 6) if lower is not None else None,
        'upper_limit': round(upper, 6) if upper is not None else None,
    }


def compute_correlation_scatter(df, param_x, param_y, metadata=None,
                                iqr_multiplier: float = 1.5):
    """Build scatter-point series and Pearson r for two parameters.

    Returns a dict with ``param_x``, ``param_y``, ``n``, ``pearson_r``,
    ``p_value`` (two-sided, ``None`` when r is undefined),
    ``series_data`` (one series per site if a site column exists, otherwise
    a single "Data" series), and ``dedupe`` (coordinate dedupe info: CP
    retests keep only the last record per die, so n/r/points are die-based).

    The two axes are aligned **positionally** (row order), never by ``df.index``
    label: the deduped frame can still carry duplicate labels, and label-based
    joins would cross-pair rows (a phantom die) or raise.
    """
    # 视图筛选（bin1/仅 fail 项等）发生在调用前，这里只做坐标去重：
    # 重测记录会把同一个 die 数两次、把 r 拉向重测样本。
    df, dedupe = dedupe_by_coordinate(df)
    # 两轴对齐必须**位置化**（ANALYSIS-2/S3）：去重只是保留原始 index，而解析器
    # 给的行号标签可以重复。老写法让两个 ``filter_finite`` 各自丢非有限行，再用
    # ``index.intersection`` + ``.loc[标签]`` 对齐——同一标签命中多行时 A 行的 x 会
    # 配到 B 行的 y（凭空造出一个不存在的 die），且 ``n``（交集长度）与点数
    # （.loc 展开后的长度）各说各话；带 Site 列时两侧长度不等直接
    # ``IndexError`` → 500（lessons 2026-11-28「位置 ≠ 索引」同源）。
    # 有限性判据复用晶圆侧同一份谓词：coordinate_axes/coordinate_finiteness
    # 内部即 ``pd.to_numeric(errors='coerce').astype(float)`` + ``np.isfinite``，
    # 一并覆盖 str/bool/可空整型列的 coerce（R4①，服务层对直连调用也要容错 R3②）。
    x_raw, y_raw = coordinate_axes(df, param_x, param_y)
    pair_mask = coordinate_finiteness(x_raw, y_raw)
    paired = pd.DataFrame({'x': x_raw[pair_mask], 'y': y_raw[pair_mask]})
    site_col = get_site_column(df)
    if site_col:
        # 站点同样按位置切片：行序与两轴严格一致，去重/非有限过滤都不会错位
        paired['_site'] = get_1d_from(df, site_col).to_numpy()[pair_mask]
    x_vals = paired['x']
    y_vals = paired['y']

    # Detect outliers for both axes, respecting spec limits (RDL)
    x_spec_limits = None
    y_spec_limits = None
    empty_meta = {'unit': '', 'lower_limit': None, 'upper_limit': None}
    x_meta = dict(empty_meta)
    y_meta = dict(empty_meta)
    if metadata:
        x_stats = compute_range_statistics(x_vals, metadata, param_x)
        y_stats = compute_range_statistics(y_vals, metadata, param_y)
        x_spec_limits = (x_stats['rdl'][0], x_stats['rdl'][1])
        y_spec_limits = (y_stats['rdl'][0], y_stats['rdl'][1])
        # 单位 + RDL 规格限（散点卡注记与 LSL/USL 线的数据源）。缺失侧为
        # None（JSON null），前端据此不画该侧；round(_, 6) 与直方图
        # lower_limit/upper_limit 同口径，挡掉浮点尾数噪声。
        x_meta = _axis_meta(x_stats)
        y_meta = _axis_meta(y_stats)

    # iqr_multiplier 跟随用户的「敏感度 (IQR 倍数)」：旧写法两轴都写死 1.5，
    # 调敏感度后直方图的异常值集合变了而散点图两轴仍按 1.5 标记，同屏矛盾。
    x_outlier_info = detect_outliers_iqr(
        x_vals, include_values=False, spec_limits=x_spec_limits,
        iqr_multiplier=iqr_multiplier,
    )
    y_outlier_info = detect_outliers_iqr(
        y_vals, include_values=False, spec_limits=y_spec_limits,
        iqr_multiplier=iqr_multiplier,
    )

    def _build_pts(xv: np.ndarray, yv: np.ndarray):
        """向量化构建 [x, y] 点列表（原实现逐行 Python 循环，
        68k 行文件 ~300ms；向量化后 ~15ms）。"""
        m = np.isfinite(xv) & np.isfinite(yv)
        return [[float(a), float(b)] for a, b in zip(xv[m], yv[m])]

    def _downsample_pts(pts):
        """大数据量保形降采样：按 x 分桶 M4/MinMax 保 y 极值轮廓
        （仅影响传输/绘制点集；pearson_r 等统计始终全量计算）。"""
        if len(pts) <= DOWN_SAMPLE_THRESHOLD:
            return pts
        x_arr = np.array([p[0] for p in pts], dtype=float)
        y_arr = np.array([p[1] for p in pts], dtype=float)
        keep = bucket_minmax_indices(x_arr, y_arr)
        return [pts[i] for i in keep]

    series_data = []
    if site_col:
        # paired 的行序即对齐后的样本序：站点分组直接取列，不再 `.loc[common_idx]`
        site_idx = paired['_site']
        x_arr = x_vals.values
        y_arr = y_vals.values
        # site_sort_key 而非 key=str：纯数字站点按数值排序，否则字符串序会把
        # Site10 排在 Site2 前面，与 histogram.py / site_yield.py 的图例顺序不一致
        #（同一产品不同图的站点顺序不同）。
        for site in sorted(site_idx.unique(), key=site_sort_key):
            smask = (site_idx == site).values
            pts = _build_pts(x_arr[smask], y_arr[smask])
            pts = _downsample_pts(pts)
            if pts:
                series_data.append({'name': f'Site {site}', 'data': pts})
    else:
        pts = _build_pts(x_vals.values, y_vals.values)
        pts = _downsample_pts(pts)
        if pts:
            series_data.append({'name': 'Data', 'data': pts})

    # n 与点数同源：都是位置化配对后剩下的行数（老写法取交集长度，重复标签下
    # 与 series 点数不一致，KPI 与图上的点对不上）。
    n = len(paired)
    pearson_r = 0.0
    p_value = None
    if n > 2:
        x_arr = x_vals.values
        y_arr = y_vals.values
        sx = np.std(x_arr, ddof=0)
        sy = np.std(y_arr, ddof=0)
        if sx > 0 and sy > 0:
            pearson_r = float(np.corrcoef(x_arr, y_arr)[0, 1])
            # p_value 与 correlation_matrix 的 p_values 同一公式同一助手：
            # t = r*sqrt((n-2)/(1-r²))，双侧 p = 2*t_sf(|t|, n-2)。
            # （不能用 2*(1 - t_cdf(|t|))：|t| 大时 1-cdf 灾难性抵消为 0。）
            # n<=2 或 σ=0 时 r 无定义 → None；|r|>=1 → p=0；r==0 → p=1。
            r = pearson_r
            if abs(r) >= 1:
                p_value = 0.0
            elif r != 0:
                t = r * np.sqrt((n - 2) / (1 - r * r))
                p_value = float(2 * t_sf(abs(t), n - 2))

    return {
        'param_x': param_x,
        'param_y': param_y,
        'n': n,
        'pearson_r': round(pearson_r, 6),
        # p 值保留完整双精度：round(_, 6) 会把大 n 的强相关 p（~1e-40）抹成
        # 0.0，前端 formatPValue 的科学计数法分支吃不到真值。
        'p_value': p_value if p_value is not None else None,
        'series_data': series_data,
        'x_meta': x_meta,
        'y_meta': y_meta,
        'x_outlier_info': x_outlier_info,
        'y_outlier_info': y_outlier_info,
        'dedupe': dedupe,
    }
