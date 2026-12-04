"""Histogram statistics computation."""

import numpy as np
import pandas as pd

from apps.analysis.services.binning import build_bin_grid
from apps.analysis.services.statistics.kde import GaussianKDE
from apps.analysis.services.statistics import (
    compute_cpk,
    compute_range_statistics,
    compute_site_stats,
    get_1d_from,
    get_site_column,
    filter_finite,
    site_sort_key,
    normal_pdf_curve,
)
from apps.analysis.services.statistics.helpers import _dense_x_grid
from apps.analysis.services.statistics.outliers import detect_outliers_iqr
from apps.analysis.services.range_limits import resolve_limits, site_table_limits
from apps.common.user_settings import DEFAULT_CPK_THRESHOLDS


def compute_kde_curve(data_series, bin_min, bin_max, n_points=200, *,
                      degraded=None, reason='kde_curve'):
    """Gaussian KDE curve sampled over ``[bin_min, bin_max]``.

    Non-parametric density estimate: unlike the normal curve it adapts to
    bimodal / multimodal / skewed shapes (common when sites or process
    populations mix).  Returns ``None`` for degenerate input (< 3 samples,
    zero variance, failed fit) so the front-end simply skips the overlay.
    ``_dense_x_grid`` keeps tight distributions (σ << grid step) from
    slipping between the evenly spaced sample points.

    ``degraded``/``reason``：内存不足时让调用方把「哪条曲线没画出来」带回响应
    而不是 500。传 list 时捕获 ``MemoryError`` → ``degraded.append(reason)``
    并返回 ``None``；不传（默认 None，multi_lot / 导出走这条路）时原样抛出。
    只捕获 ``MemoryError``：拟合失败的既有兜底（``except Exception`` → None）
    与其它异常的口径都不变。
    """
    vals = data_series.astype(float)
    if len(vals) < 3 or np.ptp(vals) == 0:
        return None
    try:
        try:
            kde = GaussianKDE(vals, bw_method='silverman')
        except MemoryError:
            # MemoryError 是 Exception 子类：不先重抛就会被下面的宽兜底
            # 静默吞成 None，降级通道拿不到信号。
            raise
        except Exception:
            return None
        x = _dense_x_grid(bin_min, bin_max, n_points,
                          float(vals.mean()), float(vals.std(ddof=0)))
        y = kde(x)
        if np.max(y) <= 0:
            return None
        return [[round(float(xi), 6), round(float(yi), 6)] for xi, yi in zip(x, y)]
    except MemoryError:
        if degraded is None:
            raise
        degraded.append(reason)
        return None


def _kde_with_reason(data_series, bin_min, bin_max, degraded, reason):
    """``compute_kde_curve`` 的第二道网：把逃出 KDE 管线的 ``MemoryError`` 归到
    *reason* 上，而不是让整条直方图请求变 503。

    兜的是 ``compute_kde_curve`` **try 之外**的分配：``data_series.astype(float)``
    等前置拷贝与参数预处理不受内层捕获保护，内存不足时会原样逃出。只有
    ``degraded`` 给定时才降级，否则照旧抛。
    """
    try:
        return compute_kde_curve(data_series, bin_min, bin_max,
                                 degraded=degraded, reason=reason)
    except MemoryError:
        if degraded is None:
            raise
        degraded.append(reason)
        return None


def resolve_bin_range(range_type, stats, custom_low, custom_high, data_series):
    """选出 ``range_type`` 对应的分箱区间，并保证 X 轴宽度恒 > 0。

    Binning range follows the selected range_type so the X-axis zooms to the
    region of interest (e.g. selecting "3 Sigma" spreads a tight distribution
    across the bins instead of collapsing it into a single RDL-width bin).
    """
    if range_type == 'CL' and custom_low is not None and custom_high is not None:
        bin_min, bin_max = float(custom_low), float(custom_high)
    else:
        bin_min, bin_max = resolve_limits(range_type, stats)
        # 单边限值（如 LSL='0'、USL='MAX'/'Min' 占位 → resolve_spec_limits 对该侧
        # 返回 None）：旧兜底 `= stats['rdl'][0], stats['rdl'][1]` 把同一对值原样
        # 赋回，是空操作 —— None 一路活到 safe_gap(None, x) 抛 TypeError → 500，
        # 而 range_type 默认就是 'RDL'。改为逐侧回退数据范围（与
        # multi_lot._resolve_multi_range 的单侧回退同语义）。
        if bin_min is None:
            bin_min = float(data_series.min())
        if bin_max is None:
            bin_max = float(data_series.max())

    # Degenerate range (missing/zero-width limits, or std==0 for sigma ranges):
    # fall back to the actual data range, then to a ±0.5 window, so ECharts
    # never receives a zero-width axis.
    if bin_min == bin_max:
        bin_min = float(data_series.min())
        bin_max = float(data_series.max())
    if bin_min == bin_max:
        bin_min -= 0.5
        bin_max += 0.5
    return bin_min, bin_max


def compute_histogram_stats(df, metadata, param, site_col,
                            range_type='RDL', custom_low=None, custom_high=None,
                            iqr_multiplier=1.5, cpk_thresholds=None,
                            include_kde=True, kde_variant=None, degraded=None,
                            site_only_item_fail_mask=None):
    """Compute histogram binning, CPK stats, and per-site histograms.

    ``cpk_thresholds`` 是 ``apps.common.user_settings.CpkThresholds``：账号在系统设置
    里配的 A/B/C 分级阈值，决定 cpk_level / cpk_color（None = 用 1.67/1.33/1.0 默认）。

    Returns the same dict that ``AnalysisViewSet.histogram`` built inline,
    or ``None`` when there is no valid data for *param*.

    ``range_type`` selects which range drives the histogram binning (and thus
    the X-axis span): ``'RDL'`` (spec limits), ``'DR'``/``'CL'`` (data range),
    ``'S3'``/``'S4'``/``'S6'`` (±3/4/6 sigma).  CPK always stays anchored to
    the spec limits (RDL) regardless of ``range_type``, except in ``'CL'`` mode:
    when ``custom_low``/``custom_high`` are both provided they are treated as
    user-supplied spec limits, so an extra ``custom_cpk`` (with level/color) is
    computed against them while the RDL-anchored ``cpk`` is kept so the UI can
    show before/after values; with outliers present the same pair is also
    computed on the filtered stats (``filtered_custom_cpk``), so the CL dual
    cards follow the「异常值处理」switch like the single CPK card.
    ``custom_low``/``custom_high`` override the binning range when
    ``range_type == 'CL'`` and both are provided.
    ``iqr_multiplier`` controls outlier detection sensitivity (default 1.5).

    ``include_kde``/``kde_variant`` 是切测试项的单价开关（实测一条 KDE 曲线 ~32ms，
    而界面只显示一条，见 ``HistogramChart.vue`` 的「KDE含异常值」二选一）：
      - 两者都不传（默认）= 旧口径，两条曲线都算 —— 导出与历史用例依赖这个默认值；
      - ``include_kde=False`` = 一条都不算（前端没勾 KDE 曲线时）；
      - ``kde_variant='all'`` = 只算全量那条（勾了「KDE含异常值」）；
      - ``kde_variant='filtered'`` = 只算剔除异常值那条；该参数没有异常值时界面
        本来就读全量曲线，所以回退成只算全量那条 —— 任何组合下 KDE 最多算一条。
    响应仍用原来那两个键（``kde_curve`` / ``filtered_kde_curve``），并回带本次归一后的
    ``kde_variant``：前端据此判断「这条响应算的是不是当前开关要的那条」，开关刚翻转、
    新响应未到时不拿旧口径曲线顶替（``resolveKdeCurve``）。

    ``site_stats`` 的判定限跟随 ``range_type``（CL 时跟用户自定义限），与 Site 统计
    表原本单独调的 ``/statistics/site_stats/`` 同口径 —— 两者共用
    ``range_limits.site_table_limits``，前端因此不必为同一张表再发一个请求。

    ``site_only_item_fail_mask`` 为 None 时 ``site_stats_only_item_fail`` 为 None；
    非 None 时**原** ``site_stats`` 仍按整份数据计算，同时把掩码 reindex 到
    ``data_series`` 后额外产出一份 ``site_stats_only_item_fail``（2026-11-27 起
    前端同卡片堆叠两张表）。直方图统计卡、DR/CL 取数范围与 ``site_table_limits``
    始终基于整份当前过滤数据。
    """
    th = cpk_thresholds or DEFAULT_CPK_THRESHOLDS
    data_series = filter_finite(get_1d_from(df, param))
    if len(data_series) == 0:
        return None

    stats = compute_range_statistics(data_series, metadata, param)

    # Detect outliers using IQR method, respecting spec limits (RDL)
    outlier_info = detect_outliers_iqr(
        data_series, include_values=True,
        spec_limits=(stats['rdl'][0], stats['rdl'][1]),
        iqr_multiplier=iqr_multiplier,
    )
    cpk_result = compute_cpk(
        stats['mean'], stats['std'], stats['rdl'][0], stats['rdl'][1],
        **th.as_kwargs(),
    )

    # Custom-limit CPK: in 'CL' mode the user-supplied bounds act as spec
    # limits, so recompute capability against them.  The RDL-anchored cpk
    # above is kept unchanged so the front-end can show both when they differ.
    custom_cpk = None
    custom_cpk_level = None
    custom_cpk_color = None
    if range_type == 'CL' and custom_low is not None and custom_high is not None:
        custom_cpk_result = compute_cpk(
            stats['mean'], stats['std'],
            float(custom_low), float(custom_high),
            **th.as_kwargs(),
        )
        custom_cpk = round(custom_cpk_result['cpk'], 4)
        custom_cpk_level = custom_cpk_result['cpk_level']
        custom_cpk_color = custom_cpk_result['cpk_color']

    # Compute filtered statistics (excluding outliers)
    filtered_cpk = None
    filtered_cpk_level = None
    filtered_cpk_color = None
    filtered_custom_cpk = None
    filtered_custom_cpk_level = None
    filtered_custom_cpk_color = None
    filtered_mean = None
    filtered_std = None
    filtered_data_min = None
    filtered_data_max = None
    filtered_sigma3_min = filtered_sigma3_max = None
    filtered_sigma4_min = filtered_sigma4_max = None
    filtered_sigma6_min = filtered_sigma6_max = None
    filtered_normal_curve = None
    normal_data = None
    if outlier_info['has_outliers'] and outlier_info['normal_count'] > 1:
        normal_data = data_series[
            (data_series >= outlier_info['lower_bound']) &
            (data_series <= outlier_info['upper_bound'])
        ]
        if len(normal_data) > 1:
            filtered_mean = round(float(normal_data.mean()), 6)
            filtered_std = round(float(normal_data.std(ddof=0)), 6)
            filtered_data_min = round(float(normal_data.min()), 6)
            filtered_data_max = round(float(normal_data.max()), 6)
            if filtered_std > 0:
                # 裁剪口径 σ 区间：与 filtered_mean/std 同源。前端开启异常值
                # 裁剪时卡片与图表标记线必须用这组值，而不是全量数据的
                # sigma3/4/6（否则同一界面出现两套 σ 区间）
                filtered_sigma3_min = round(filtered_mean - 3 * filtered_std, 6)
                filtered_sigma3_max = round(filtered_mean + 3 * filtered_std, 6)
                filtered_sigma4_min = round(filtered_mean - 4 * filtered_std, 6)
                filtered_sigma4_max = round(filtered_mean + 4 * filtered_std, 6)
                filtered_sigma6_min = round(filtered_mean - 6 * filtered_std, 6)
                filtered_sigma6_max = round(filtered_mean + 6 * filtered_std, 6)
                filtered_normal_curve = None  # 需 bin_min/bin_max，响应前计算
                filtered_cpk_result = compute_cpk(
                    filtered_mean, filtered_std,
                    stats['rdl'][0], stats['rdl'][1],
                    **th.as_kwargs(),
                )
                filtered_cpk = round(filtered_cpk_result['cpk'], 4)
                filtered_cpk_level = filtered_cpk_result['cpk_level']
                filtered_cpk_color = filtered_cpk_result['cpk_color']
                # CL 双卡在裁剪口径下同样跟随：用 filtered_mean/std 对自定义限重算
                if range_type == 'CL' and custom_low is not None \
                        and custom_high is not None:
                    fc_result = compute_cpk(
                        filtered_mean, filtered_std,
                        float(custom_low), float(custom_high),
                        **th.as_kwargs(),
                    )
                    filtered_custom_cpk = round(fc_result['cpk'], 4)
                    filtered_custom_cpk_level = fc_result['cpk_level']
                    filtered_custom_cpk_color = fc_result['cpk_color']

    site_data = None
    # 2026-11-27：原表口径始终保留；「仅此项 Fail」改为**追加**第二份数组，
    # 不再替换原表（前端同卡片堆叠展示）。flag 关闭时该键恒为 None。
    site_data_only_item = None
    site_idx = None
    if site_col:
        # 用已 coerce 的 data_series（filter_finite 后）而不是原始列：
        # 原始列可能是 str/bool dtype，与 float 限值比较直接抛
        # "Invalid comparison between dtype=str and float" → 500。
        # site 索引按 data_series 对齐，与下方 site_histograms 的
        # site_idx_aligned = site_idx[data_series.index] 同源——否则 NaN/inf 行
        # 不进直方图分母却进 site 分母，同一响应里 ALL Site 良率与
        # site_histograms 互相矛盾。
        # 判定限跟随 range_type（CPK 不跟随，恒锚 RDL）：与独立端点
        # /statistics/site_stats/ 共用 site_table_limits，前端因此不必为
        # 同一张 Site 统计表再发一个请求（2026-10-17 切测试项提效）。
        site_lo, site_hi = site_table_limits(range_type, stats,
                                             custom_low, custom_high)
        site_idx = get_1d_from(df, site_col)
        site_index = site_idx.loc[data_series.index]
        site_data = compute_site_stats(
            data_series, site_index, site_lo, site_hi, None, None, False)
        if site_only_item_fail_mask is not None:
            eligible = site_only_item_fail_mask.reindex(
                data_series.index, fill_value=False)
            only_series = data_series[eligible]
            only_index = site_index.loc[only_series.index]
            site_data_only_item = (
                compute_site_stats(
                    only_series, only_index, site_lo, site_hi, None, None, False)
                if len(only_series) else []
            )

    # Binning range + 退化区间的兜底见 resolve_bin_range
    bin_min, bin_max = resolve_bin_range(range_type, stats, custom_low,
                                         custom_high, data_series)
    # Bin edges & centers must exist before the density curves: the curves
    # sample over the full visible X-axis — bin_centers[0..-1], which extend
    # one gap past the underflow/overflow bin centres — so they fill the
    # axis edge to edge instead of stopping at the binning bounds.
    inner_edges, bin_centers, _ = build_bin_grid(bin_min, bin_max)

    # KDE curve: non-parametric density overlay.  Two variants mirroring the
    # normal curve pair: ``kde_curve`` covers ALL data (so out-of-spec / fail
    # values surface as their own bump, and off-mode bars stay consistent),
    # ``filtered_kde_curve`` drops IQR outliers (main peak stays faithful).
    # The front-end picks by its「KDE含异常值」toggle (``filtered`` 为 None 时回退
    # 全量那条)，且裁剪口径由 ``outlierHandling`` 在前端挑选、不额外发请求。
    # 一条 KDE ≈32ms（实测 ETS88 35k 行 × 200 采样网格），而界面只显示一条，
    # 所以 ``kde_variant`` 只算要用的那条；默认（两个键都可能出值）保持旧口径。
    kde_curve = None
    filtered_kde_curve = None
    if include_kde:
        x_lo, x_hi = bin_centers[0], bin_centers[-1]
        has_filtered_source = normal_data is not None and len(normal_data) > 1
        want_filtered = (kde_variant in (None, 'filtered')) and has_filtered_source
        # 'filtered' 但没异常值 → 界面本来就读全量曲线，回退的那一条必须算出来
        want_raw = (kde_variant in (None, 'all')) or (
            kde_variant == 'filtered' and not want_filtered)
        if want_raw:
            kde_curve = _kde_with_reason(data_series, x_lo, x_hi,
                                         degraded, 'kde_curve')
        if want_filtered:
            filtered_kde_curve = _kde_with_reason(normal_data, x_lo, x_hi,
                                                  degraded, 'filtered_kde_curve')

    # 正态 PDF 曲线（与 KDE 同采样区间，覆盖整个可见 X 轴）：raw 与裁剪口径
    # 各一份，前端按异常值处理开关选择——公式单一来源 normal_pdf_curve
    normal_curve = normal_pdf_curve(stats['mean'], stats['std'], bin_centers[0], bin_centers[-1])
    if filtered_std is not None and filtered_std > 0:
        filtered_normal_curve = normal_pdf_curve(filtered_mean, filtered_std, bin_centers[0], bin_centers[-1])

    # Build bin edges with underflow (-inf) and overflow (+inf) bins.
    # 25 inner edges step from bin_min by data_gap (range/20) → 24 normal
    # bins (first 20 cover [bin_min, bin_max]); the two catch-all bins keep
    # values outside the selected range visible (and colourable as fail bins).
    all_bins = np.array([-np.inf] + inner_edges + [np.inf])
    # 27 edges → 26 bins: 1 underflow + 24 normal + 1 overflow

    total_count = len(data_series)
    hist_counts, _ = np.histogram(data_series.dropna(), bins=all_bins)
    # 6 位小数保精度：1/50000 = 0.002% 若 round 到 2 位会归零，前端柱高为 0
    # 看不到 fail bin（回归：tiny-fail-bar）。count==0 时保持 0.0。
    bin_percentages = [
        round(c / total_count * 100, 6) if total_count > 0 else 0.0
        for c in hist_counts
    ]
    # 原始计数随响应下发（与 bin_centers 对齐），tooltip 显示数量
    bin_counts = [int(c) for c in hist_counts]

    site_histograms = None
    if site_col and site_idx is not None and len(site_idx.unique()) >= 1:
        # Always populate site_histograms when a Site column is present,
        # including the single-site case. Previously the `> 1` guard left
        # the field as None for one-site files, so the front-end histogram
        # mis-labelled the lone site as "数据分布". Single-site series are
        # visually identical to multi-site ones in the chart; only the
        # legend / colour assignment changes.
        site_histograms = {}
        site_idx_aligned = site_idx[data_series.index]

        for site in sorted(site_idx_aligned.unique(), key=site_sort_key):
            mask = (site_idx_aligned == site).values \
                if hasattr(site_idx_aligned, 'values') \
                else (site_idx_aligned == site)
            if isinstance(mask, pd.Series):
                mask = mask.values
            vals = data_series[mask]
            if len(vals) > 0:
                site_hist, _ = np.histogram(vals, bins=all_bins)
                # Use total_count (all sites) as denominator, matching Excel
                # 6 位小数保精度，与 bin_percentages 同口径（小百分比不归零）
                site_histograms[str(site)] = [
                    round(c / total_count * 100, 6) if total_count > 0 else 0.0
                    for c in site_hist
                ]

    return {
        'mean': round(stats['mean'], 6),
        # 前端 Median 统计卡消费此字段：响应此前从不带 median，卡片永远显示 '-'
        'median': round(float(data_series.median()), 6),
        'std': round(stats['std'], 6),
        'unit': stats['unit'],
        # 规格限缺失时为 None（JSON null），前端据此**不画** LSL/USL 线。
        # 旧行为回退 0.0，会在 0 处画出一条不存在的幻影限值线，
        # 并把 CPK 拉成 −|μ|/(3σ) 的大负数。
        'lower_limit': round(stats['rdl'][0], 6) if stats['rdl'][0] is not None else None,
        'upper_limit': round(stats['rdl'][1], 6) if stats['rdl'][1] is not None else None,
        'cp': round(cpk_result['cp'], 4) if cpk_result['cp'] is not None else None,
        'cpk': round(cpk_result['cpk'], 4),
        'cp_level': cpk_result['cp_level'],
        'cpk_level': cpk_result['cpk_level'],
        'cp_color': cpk_result['cp_color'],
        'cpk_color': cpk_result['cpk_color'],
        'data_min': round(stats['dr'][0], 6),
        'data_max': round(stats['dr'][1], 6),
        'sigma3_min': round(stats['s3'][0], 6),
        'sigma3_max': round(stats['s3'][1], 6),
        'sigma4_min': round(stats['s4'][0], 6),
        'sigma4_max': round(stats['s4'][1], 6),
        'sigma6_min': round(stats['s6'][0], 6),
        'sigma6_max': round(stats['s6'][1], 6),
        'site_stats': site_data,
        'site_stats_only_item_fail': site_data_only_item,
        'site_histograms': site_histograms,
        'bin_centers': [round(c, 6) for c in bin_centers],
        'bin_percentages': bin_percentages,
        'bin_counts': bin_counts,
        'kde_curve': kde_curve,
        'filtered_kde_curve': filtered_kde_curve,
        # 回带本次请求归一后的口径（None = 旧口径两条都算）：前端按响应而不是
        # 当前开关选曲线，开关翻转后到新响应到达前不会拿旧口径曲线顶替。
        'kde_variant': kde_variant,
        # 降级上报：哪条曲线因内存不足没算出来（空数组也恒带，前端可直接读）
        'degraded': list(degraded or []),
        'normal_curve': normal_curve,
        'filtered_normal_curve': filtered_normal_curve,
        'total_count': len(data_series),
        'outlier_info': outlier_info,
        'filtered_cpk': filtered_cpk,
        'filtered_cpk_level': filtered_cpk_level,
        'filtered_cpk_color': filtered_cpk_color,
        'filtered_mean': filtered_mean,
        'filtered_std': filtered_std,
        'filtered_data_min': filtered_data_min,
        'filtered_data_max': filtered_data_max,
        'filtered_sigma3_min': filtered_sigma3_min,
        'filtered_sigma3_max': filtered_sigma3_max,
        'filtered_sigma4_min': filtered_sigma4_min,
        'filtered_sigma4_max': filtered_sigma4_max,
        'filtered_sigma6_min': filtered_sigma6_min,
        'filtered_sigma6_max': filtered_sigma6_max,
        'custom_cpk': custom_cpk,
        'custom_cpk_level': custom_cpk_level,
        'custom_cpk_color': custom_cpk_color,
        'filtered_custom_cpk': filtered_custom_cpk,
        'filtered_custom_cpk_level': filtered_custom_cpk_level,
        'filtered_custom_cpk_color': filtered_custom_cpk_color,
        'custom_low': float(custom_low) if range_type == 'CL' and custom_low is not None else None,
        'custom_high': float(custom_high) if range_type == 'CL' and custom_high is not None else None,
    }
